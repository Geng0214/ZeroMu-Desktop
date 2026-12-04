import { z } from "zod";
import type { SessionManager, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { canvasOperations } from "@toonflow/tool-canvas/runtime";
import type { CanvasContext, QuestionContext } from "@toonflow/tools-scaffold/runtime";
import { readProject } from "@/utils/production";

const planEntryType = "toonflowPlanMode";
const planParameters = z.strictObject({ plan: z.string().trim().min(1).max(64_000).regex(/^#\s+\S/, "计划须以 Markdown 一级标题开头") });
const readOnlyCanvasTools = new Set(["getCanvas", "findCanvasNodes", "getCanvasNodes", "getCanvasEdges"]);

export const planInstructions = "计划模式已开启。读取当前画布和制作记录，先与用户确认目标和缺失信息。用 Markdown 一级标题开始写完整计划，调用 exit_plan_mode 提交给用户评审。在本轮不修改工作区、画布、素材或设置，不启动生成，不委派任务。若用户要求继续规划，按反馈修订后重新提交。获批后简短确认，等待下一轮执行。";

export function readAgentPlan(history: SessionManager) {
  const entry = history.getBranch().findLast(item => item.type === "custom" && item.customType === planEntryType);
  return entry?.type === "custom" && entry.data === true;
}

export function setAgentPlan(history: SessionManager, active: boolean) {
  if (readAgentPlan(history) !== active) history.appendCustomEntry(planEntryType, active);
  return active;
}

export function createPlanningTools(cwd: string, history: SessionManager, canvas: CanvasContext | undefined, question: QuestionContext | undefined, onApproved: () => void): ToolDefinition[] {
  const tools: ToolDefinition[] = [{
    name: "getProjectProduction", label: "读取制作记录",
    description: "读取当前工作空间的制作单元、镜头、素材版本、候选及用户采用状态。",
    parameters: z.toJSONSchema(z.strictObject({})),
    async execute(_id, _params, signal) {
      signal?.throwIfAborted();
      const project = await readProject(cwd);
      return { content: [{ type: "text", text: JSON.stringify(project) }], details: project };
    },
  }];
  // ACT: 只注册明确审过的内置读取操作，计划阶段不加载插件或动态节点函数。
  if (canvas) tools.push(...canvasOperations.filter(operation => readOnlyCanvasTools.has(operation.name)).map<ToolDefinition>(operation => ({
    name: operation.name, label: operation.label, description: operation.description,
    parameters: z.toJSONSchema(operation.parameters, { io: "input", target: "draft-07" }),
    executionMode: "sequential",
    async execute(_id, params, signal) {
      signal?.throwIfAborted();
      const result = await canvas.call({ name: operation.name, args: operation.parameters.parse(params) }, signal);
      return { content: [{ type: "text", text: JSON.stringify(result ?? null) }], details: result };
    },
  })));
  if (question) tools.push({
    name: "exit_plan_mode", label: "提交计划",
    description: "请用 Markdown 一级标题开头提交完整计划。用户批准后计划模式关闭，要求修改时根据反馈修订。",
    parameters: z.toJSONSchema(planParameters, { io: "input", target: "draft-07" }),
    executionMode: "sequential",
    async execute(id, params, signal) {
      if (!readAgentPlan(history)) throw new Error("当前对话未开启计划模式");
      const { plan } = planParameters.parse(params);
      const response = await question.ask(id, {
        title: "计划评审", question: plan,
        fields: [
          { field: "decision", title: "评审结果", type: "radio", options: ["approve", "reject"], required: true },
          { field: "feedback", title: "修改意见", type: "textarea" },
        ],
      }, signal);
      signal?.throwIfAborted();
      if (response.values?.decision !== "approve") {
        const feedback = response.values?.feedback;
        return { content: [{ type: "text", text: typeof feedback === "string" ? `用户要求修改计划。反馈：${feedback}` : "计划未获批准，请询问修改意见后继续规划。" }], details: { approved: false } };
      }
      setAgentPlan(history, false);
      onApproved();
      return { content: [{ type: "text", text: "用户已批准这份计划。请简短确认，下一轮执行。" }], details: { approved: true } };
    },
  });
  return tools;
}
