import axios from 'axios';
import useWorkspaceFiles from '@/lib/workspaceFiles';
import { canvasLayout } from '@/lib/canvasStorage';
import { isCanvasFile, writeCanvasInfo, canvasContentName } from './canvasFile';
import type { Node } from '@vue-flow/core';

function conflict(error: unknown) {
  return axios.isAxiosError<{ data?: { code?: string } }>(error) && error.response?.status === 409 && error.response.data.data?.code === 'EEXIST';
}

export default async function createCanvas(directory: string, signal?: AbortSignal, nodes: Node[] = []) {
  const files = useWorkspaceFiles(directory);
  const { folder, folderCanvas, recursive } = await canvasLayout(directory);
  const entries = (await files.list(folder, signal)).entries;
  let count = 0;
  let highestNumber = 0;
  for (const entry of entries) {
    signal?.throwIfAborted();
    const isFolder = entry.type === 'directory' && !!folder;
    if (isFolder) {
      if (!await isCanvasFile(files, `${folder}/${entry.name}/${canvasContentName}`, signal)) continue;
    } else if (entry.type !== 'file' || !/\.json$/i.test(entry.name) || !await isCanvasFile(files, entry.path, signal)) continue;
    count++;
    const name = isFolder ? entry.name : entry.name.replace(/\.json$/i, '');
    const number = Number(name.match(/^(?:无限)?画布(\d+)$/i)?.[1] ?? 0);
    if (Number.isSafeInteger(number)) highestNumber = Math.max(highestNumber, number);
  }
  const flow = { nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
  for (let number = Math.max(count, highestNumber) + 1; ; number++) {
    signal?.throwIfAborted();
    const name = `${recursive ? '画布' : '无限画布'}${number}`;
    const diskText = JSON.stringify({ toonflowCanvas: true, ...flow });
    if (folderCanvas) {
      // 只清理由本次创建的文件夹；同名画布已存在时跳到下一个编号，绝不删除既有内容。
      const fresh = await files.mkdir(`${folder}/${name}`, signal).then(() => true, error => {
        if (conflict(error)) return false;
        throw error;
      });
      if (!fresh) continue;
      const id = `${folder}/${name}/${canvasContentName}`;
      try {
        await files.write(id, diskText, true, signal);
        await writeCanvasInfo(files, id, { nodeCount: nodes.length, edgeCount: 0 });
        return { id, name, flow, diskText };
      } catch (error) {
        await files.remove(`${folder}/${name}`, true).catch(() => {});
        throw error;
      }
    }
    const id = `${folder ? folder + '/' : ''}${name}.json`;
    try {
      await files.write(id, diskText, true, signal);
      return { id, name, flow, diskText };
    } catch (error) {
      if (!conflict(error)) throw error;
    }
  }
}
