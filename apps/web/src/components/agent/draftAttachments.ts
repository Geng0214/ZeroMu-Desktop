import { ElMessage } from "element-plus";
import type { AgentAttachment } from "./types";

export function appendDraftAttachments(files: File[], attachments: AgentAttachment[]) {
  for (const file of files) {
    const mimeType = file.type || (/\.txt$/i.test(file.name) ? "text/plain" : "");
    if (!/^(image|video)\//.test(mimeType) && mimeType !== "text/plain") {
      ElMessage.warning("只支持图片、视频和纯文本文件");
      continue;
    }
    if (!file.size || file.size > 100 * 1024 * 1024) {
      ElMessage.warning("附件不能为空且不能超过 100 MB");
      continue;
    }
    if (mimeType === "text/plain" && file.size > 400000) {
      ElMessage.warning("文本附件不能超过 400000 字节");
      continue;
    }
    if (attachments.length >= 20) {
      ElMessage.warning("每条消息最多添加 20 个附件");
      break;
    }
    attachments.push({ name: file.name, path: "", mimeType, file });
  }
}
