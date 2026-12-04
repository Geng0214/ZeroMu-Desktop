import { ElMessage } from "element-plus";
import { computed, ref, watch } from "vue";

type VoicePhase = "idle" | "starting" | "listening" | "stopping";
type SpeechResult = { isFinal: boolean; 0: { transcript: string } };

interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export function useVoiceInput(available: () => boolean, ready: () => boolean, insert: (text: string) => Promise<void>) {
  const speechWindow = window as Window & { SpeechRecognition?: new () => BrowserRecognition; webkitSpeechRecognition?: new () => BrowserRecognition };
  const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
  const supported = Boolean(Recognition);
  const phase = ref<VoicePhase>("idle");
  const active = computed(() => phase.value !== "idle");
  const transcript = ref("");
  const holding = ref(false);
  let hold: { id: number; x: number; y: number; timer: number } | undefined;
  let recognition: BrowserRecognition | undefined;

  function clearHold() {
    if (hold) window.clearTimeout(hold.timer);
    hold = undefined;
  }

  function reset() {
    const current = recognition;
    if (current) current.onstart = current.onend = current.onerror = current.onresult = null;
    recognition = undefined;
    phase.value = "idle";
    transcript.value = "";
    holding.value = false;
    clearHold();
    return current;
  }

  function cancel() {
    try { reset()?.abort(); } catch (error) { console.warn("关闭语音输入失败", error); }
  }

  function stop(current: BrowserRecognition) {
    try { current.stop(); } catch {
      cancel();
      ElMessage.warning("无法结束语音识别，请重试");
    }
  }

  function finish() {
    if (!recognition || phase.value === "stopping") return;
    const started = phase.value === "listening";
    phase.value = "stopping";
    if (started) stop(recognition);
  }

  function start(isHeld: boolean) {
    if (!available() || !ready() || active.value) return;
    if (!Recognition) return ElMessage.info("当前环境不支持语音输入");
    try {
      const current = new Recognition();
      let finalText = "";
      recognition = current;
      current.lang = "zh-CN";
      current.continuous = true;
      current.interimResults = true;
      current.onstart = () => {
        if (phase.value === "stopping") stop(current);
        else phase.value = "listening";
      };
      current.onresult = ({ results }) => {
        let interimText = "";
        finalText = "";
        for (const result of Array.from(results)) {
          if (result.isFinal) finalText += result[0].transcript;
          else interimText += result[0].transcript;
        }
        transcript.value = finalText + interimText;
      };
      current.onend = () => {
        reset();
        if (finalText.trim() && available()) void insert(finalText.trim());
      };
      current.onerror = ({ error }) => {
        reset();
        if (error === "aborted") return;
        if (error === "not-allowed") return ElMessage.warning("无法使用麦克风，请检查系统或浏览器中的麦克风权限");
        if (error === "service-not-allowed") return ElMessage.warning("当前浏览器或 WebView 的语音服务不可用");
        if (error === "audio-capture") return ElMessage.warning("无法读取麦克风，请检查设备连接或占用情况");
        if (error === "no-speech") return ElMessage.info("没有听清语音，可以再试一次");
        ElMessage.warning("语音识别暂时不可用，可以继续输入文字");
      };
      holding.value = isHeld;
      phase.value = "starting";
      current.start();
    } catch {
      reset();
      ElMessage.warning("无法启动语音输入，请检查麦克风设置");
    }
  }

  function toggle() {
    if (active.value) finish();
    else start(false);
  }

  function beginHold(event: PointerEvent) {
    if (!supported || !available() || !ready() || active.value || !event.isPrimary || event.button !== 0 || hold ||
        (event.target instanceof Element && event.target.closest("[data-agent-mention]"))) return;
    hold = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: window.setTimeout(() => start(true), 480) };
  }

  function moveHold(event: PointerEvent) {
    if (!holding.value && hold?.id === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 8) clearHold();
  }

  function endHold(event: PointerEvent) {
    if (hold?.id !== event.pointerId) return;
    clearHold();
    if (holding.value) finish();
  }

  function cancelHold(event: PointerEvent) {
    if (hold?.id === event.pointerId) cancel();
  }

  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || !active.value) return;
    event.stopPropagation();
    event.preventDefault();
    cancel();
  }

  function cancelWhenHidden() {
    if (document.hidden) cancel();
  }

  watch(available, (enabled, _previous, onCleanup) => {
    if (!enabled) return;
    window.addEventListener("pointermove", moveHold, true);
    window.addEventListener("pointerup", endHold, true);
    window.addEventListener("pointercancel", cancelHold, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", cancelOnEscape, true);
    document.addEventListener("visibilitychange", cancelWhenHidden);
    onCleanup(() => {
      window.removeEventListener("pointermove", moveHold, true);
      window.removeEventListener("pointerup", endHold, true);
      window.removeEventListener("pointercancel", cancelHold, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", cancelOnEscape, true);
      document.removeEventListener("visibilitychange", cancelWhenHidden);
      cancel();
    });
  }, { immediate: true, flush: "sync" });
  return { active, phase, transcript, holding, supported, beginHold, toggle };
}
