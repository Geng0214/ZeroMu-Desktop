<template>
  <section class="legacyAnimationEditor" role="dialog" aria-label="编辑动画关键帧" @pointerdown.stop @keydown.esc.prevent.stop="emit('close')">
    <header>
      <strong>{{ clip.name }} · 关键帧</strong>
      <button type="button" aria-label="关闭关键帧编辑" title="关闭" @click="emit('close')"><icon-x :size="16" /></button>
    </header>
    <label v-if="joints.length"><span>关节</span><select v-model.number="jointIndex" :disabled="disabled" @change="frameIndex = 0"><option v-for="(joint, index) in joints" :key="joint.joint" :value="index">{{ jointNames[joint.joint] }}</option></select></label>
    <label><span>关键帧</span><select v-model.number="frameIndex" :disabled="disabled"><option v-for="(frame, index) in frames" :key="index" :value="index">{{ index + 1 }} · {{ Number(frame.time.toFixed(3)) }} 秒</option></select></label>
    <label v-if="currentFrame"><span>时间（秒）</span><input type="number" step="any" :value="currentFrame.time" :disabled="disabled || frameIndex === 0" @change="changeFrame('time', 0, $event)" /></label>
    <fieldset v-for="field in fields" :key="field.name">
      <legend>{{ field.label }}</legend>
      <label v-for="(axis, index) in axes" :key="axis"><span>{{ axis }}</span><input type="number" step="any" :value="field.value[index]" :disabled="disabled" :aria-label="`${field.label} ${axis}`" @change="changeFrame(field.name, index, $event)" /></label>
    </fieldset>
    <p v-if="error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { performanceClipSchema, type PerformanceClip } from "./performanceClips";

const props = defineProps<{ clip: Extract<PerformanceClip, { kind: "transform" | "pose" }>; disabled: boolean }>();
const emit = defineEmits<{ change: [clip: PerformanceClip]; close: [] }>();
const jointNames = {
  hips: "髋部", spine: "躯干", neck: "颈部", head: "头部", leftShoulder: "左肩", leftElbow: "左肘", leftWrist: "左腕",
  rightShoulder: "右肩", rightElbow: "右肘", rightWrist: "右腕", leftHip: "左髋", leftKnee: "左膝", leftAnkle: "左踝",
  rightHip: "右髋", rightKnee: "右膝", rightAnkle: "右踝",
};
const axes = ["X", "Y", "Z"] as const;
const labels = { position: "位置", rotation: "角度（°）", scale: "缩放" };
type FrameField = keyof typeof labels;
type FrameVector = [number, number, number];
type EditableFrame = { time: number } & Partial<Record<FrameField, FrameVector>>;
const jointIndex = ref(0);
const frameIndex = ref(0);
const error = ref("");
const joints = computed(() => props.clip.kind === "pose" ? props.clip.legacyJoints ?? [] : []);
const frames = computed<EditableFrame[]>(() => props.clip.kind === "transform" ? props.clip.keyframes : joints.value[jointIndex.value]?.keyframes ?? []);
const currentFrame = computed(() => frames.value[frameIndex.value]);
const fields = computed(() => (Object.keys(labels) as FrameField[]).flatMap(name => {
  const value = currentFrame.value?.[name];
  return value ? [{ name, label: labels[name], value }] : [];
}));

function changeFrame(field: FrameField | "time", axis: number, event: Event) {
  const frame = currentFrame.value;
  if (!frame || props.disabled) return;
  const input = event.target as HTMLInputElement;
  const number = input.valueAsNumber;
  const original = field === "time" ? frame.time : frame[field]?.[axis];
  function updateFrame<Frame extends EditableFrame>(value: Frame, index: number): Frame {
    if (index !== frameIndex.value) return value;
    if (field === "time") return { ...value, time: number };
    const vector = value[field];
    if (!vector) return value;
    const updated: FrameVector = [...vector];
    updated[axis] = number;
    return { ...value, [field]: updated };
  }
  const clip = props.clip;
  const result = performanceClipSchema.safeParse(clip.kind === "transform" ? { ...clip, keyframes: clip.keyframes.map(updateFrame) } : {
    ...clip, legacyJoints: joints.value.map((joint, index) => index === jointIndex.value ? { ...joint, keyframes: joint.keyframes.map(updateFrame) } : joint),
  });
  if (!result.success) {
    input.value = String(original ?? "");
    error.value = field === "time" ? "时间需位于相邻关键帧之间，且不超过片段源时长。" : "请输入 −10000 到 10000 之间的数值。";
    return;
  }
  error.value = "";
  emit("change", result.data);
}
</script>

<style scoped lang="scss">
.legacyAnimationEditor {
  display: grid;
  align-content: start;
  gap: 8px;
  padding: 10px 12px;
  overflow: auto;
  color: var(--el-text-color-primary);
  font-size: 12px;
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button { display: grid; width: 26px; height: 26px; place-items: center; color: var(--el-text-color-regular); border-radius: 6px; }
    button:hover { background: var(--studioControlBackground); }
  }
  label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }
  input, select {
    box-sizing: border-box;
    width: 65%;
    min-width: 0;
    padding: 3px 5px;
    color: inherit;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color);
    border-radius: 5px;
    font: inherit;
  }
  fieldset {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    min-width: 0;
    margin: 0;
    padding: 4px 6px 6px;
    border: 1px solid var(--studioBorderColor);
    border-radius: 6px;
    input { flex: 1; }
  }
  p { margin: 0; color: var(--el-color-danger); }
}
</style>
