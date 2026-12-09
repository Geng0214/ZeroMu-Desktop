import { provide, shallowReactive } from "vue";
import { isNode, type Edge, type Node, type useVueFlow } from "@vue-flow/core";
import type { MediaToolResults, MediaToolResultState } from "@toonflow/node-shared/mediaTools";

export function useMediaToolResults(flow: ReturnType<typeof useVueFlow>, hasType: (type: string) => boolean) {
  const pending = shallowReactive(new Map<string, MediaToolResultState>());
  const isPersistent = (element: Node | Edge) => isNode(element)
    ? !pending.has(element.id)
    : !pending.has(element.source) && !pending.has(element.target);

  const results: MediaToolResults = {
    add(node, state) {
      if (!node.type || !hasType(node.type)) throw new Error("请先启用对应的结果节点插件");
      const current = flow.findNode(node.id);
      if (current || pending.has(node.id)) {
        if (!current || pending.get(node.id) !== state) throw new Error("处理结果节点已变化，请重新操作");
        flow.updateNode(node.id, { type: node.type, data: { label: node.data?.label } });
        return;
      }
      pending.set(node.id, state);
      flow.addNodes({ ...node, selectable: false, connectable: false, deletable: false, draggable: false });
    },
    discard(ids) {
      const removed = ids.filter(id => pending.has(id));
      for (const id of removed) flow.updateNode(id, { deletable: true });
      flow.removeNodes(removed);
      for (const id of removed) pending.delete(id);
    },
    commit(nodes) {
      if (nodes.some(node => !pending.has(node.id) || flow.findNode(node.id)?.type !== node.type)) {
        throw new Error("处理结果节点已变化，请重新操作");
      }
      for (const node of nodes) {
        // 结果组件只在提交后挂载，文本节点此时才读取已经落盘的字幕内容。
        flow.updateNode(node.id, { data: node.data, selectable: node.selectable, connectable: node.connectable,
          deletable: node.deletable, draggable: node.draggable });
        pending.delete(node.id);
      }
    },
  };
  provide("mediaToolResults", results);
  provide("pendingMediaToolResult", (id: string) => pending.get(id));

  function cancelAll() {
    for (const state of new Set(pending.values())) state.cancel();
    results.discard([...pending.keys()]);
  }
  return { pending, isPersistent, cancelAll };
}
