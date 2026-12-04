import type { AgentSession } from "@earendil-works/pi-coding-agent";

export type AgentDeliveryMode = "steer" | "followUp";
export type AgentQueuedMessage = { id: string; content: string };
export type AgentQueue = { runId: string; revision: number; steering: AgentQueuedMessage[]; followUp: AgentQueuedMessage[] };

const queues = new WeakMap<AgentSession, AgentQueue>();
const readySessions = new WeakSet<AgentSession>();
const queueLimit = 16;
const queuedMessageLimit = 16000;

export function getAgentQueue(session?: AgentSession): AgentQueue {
  return (session && queues.get(session)) ?? { runId: "", revision: 0, steering: [], followUp: [] };
}

export function configureAgentDelivery(session: AgentSession, onQueue: (queue: AgentQueue) => void) {
  session.setSteeringMode("all");
  session.setFollowUpMode("one-at-a-time");
  let queue: AgentQueue = { runId: crypto.randomUUID(), revision: 0, steering: [], followUp: [] };
  queues.set(session, queue);
  session.subscribe(event => {
    if (event.type === "message_end" && event.message.role === "user") readySessions.add(session);
    if (event.type !== "queue_update") return;
    queue = {
      ...queue,
      revision: queue.revision + 1,
      steering: reconcileQueue(queue.steering, event.steering),
      followUp: reconcileQueue(queue.followUp, event.followUp),
    };
    queues.set(session, queue);
    onQueue(queue);
  });
}

function reconcileQueue(previous: AgentQueuedMessage[], pending: readonly string[]) {
  return pending.map(content => previous.find(message => message.content === content) ?? { id: crypto.randomUUID(), content });
}

export async function enqueueAgentMessage(session: AgentSession, input: string, mode: AgentDeliveryMode, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const before = queues.get(session);
  if (!before || !readySessions.has(session) || !session.agent.state.isStreaming || session.isCompacting) {
    throw Object.assign(new Error("当前回复正在准备或结束，请稍后重新发送"), { status: 409 });
  }
  const content = input.trim();
  if (!content || content.length > queuedMessageLimit) throw Object.assign(new Error("排队消息需填写文字且最多 16000 个字符"), { status: 400 });
  if (/^\/skill:/.test(content)) throw Object.assign(new Error("请在当前回复结束后发送技能命令"), { status: 400 });
  const pending = [...before.steering, ...before.followUp];
  if (pending.length >= queueLimit) throw Object.assign(new Error("待处理消息已达 16 条，请等待当前队列处理"), { status: 409 });
  // ACT: SDK 按正文匹配已投递消息。拒绝重复的待处理正文，避免跨模式清掉错误的显示项。
  if (pending.some(message => message.content === content)) throw Object.assign(new Error("相同消息已在等待处理"), { status: 409 });

  // SDK 的公开 steer/followUp 直接投递至当前回复，避免 prompt 在原回复结束后自行开启另一轮。
  const queued = mode === "steer" ? session.steer(content) : session.followUp(content);
  const after = getAgentQueue(session);
  const message = (mode === "steer" ? after.steering : after.followUp).at(-1);
  await queued;
  if (after === before || !message) throw new Error("未能确认消息已入队，请刷新对话后重试");
  return { runId: after.runId, message: { ...message, mode } };
}
