import { createRouter, createWebHashHistory } from "vue-router";
import { ElMessage } from "element-plus";
import axios from "axios";
import { openIndependentCanvas, type IndependentCanvas } from "@/lib/independentCanvas";
import { useWorkspaceStore } from "@/stores/workspace";
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: "/projects", redirect: "/home" },
    {
      path: "/",
      redirect: "/home",
    },
    {
      path: "/hello",
      redirect: "/home",
    },
    {
      path: "/home",
      component: () => import("@/pages/home/index.vue"),
      beforeEnter: to => {
        if (to.query.section === "projects") return "/canvas";
        if (to.query.section === "assets") return { path: "/assets", query: { tab: "materials" } };
        if (to.query.section === "pluginMarket") return "/pluginMarket";
        return true;
      },
    },
    {
      path: "/studio/:kind(image|video|audio)",
      redirect: "/canvas",
    },
    { path: "/prompts", redirect: "/home" },
    { path: "/skills", component: () => import("@/pages/skills/index.vue") },
    { path: "/assets", component: () => import("@/pages/assets/index.vue") },
    { path: "/pluginMarket", component: () => import("@/pages/pluginMarket/index.vue") },
    { path: "/previs", component: () => import("@/pages/previs/index.vue") },
    {
      path: "/canvas",
      component: () => import("@/pages/canvasLibrary/index.vue"),
    },
    {
      path: "/workspace",
      component: () => import("@/pages/workspace/index.vue"),
    },
  ],
});
router.beforeEach(async to => {
  const workspace = useWorkspaceStore();
  await workspace.initialize();
  if (to.path === "/workspace" && to.query.canvasId === undefined && !workspace.selectedProject) {
    return { path: "/home", query: { next: to.fullPath } };
  }
  return true;
});

const resolvedCanvases = new WeakMap<object, IndependentCanvas>();
router.beforeResolve(async to => {
  if (to.path !== "/workspace" || to.query.canvasId === undefined) return;
  try {
    if (typeof to.query.canvasId !== "string" || !to.query.canvasId) throw new Error("画布编号无效");
    resolvedCanvases.set(to, await openIndependentCanvas({ canvasId: to.query.canvasId }));
  } catch (cause) {
    ElMessage.error(axios.isAxiosError(cause) ? cause.response?.data?.message || "无法打开画布" : (cause as Error).message);
    return "/canvas";
  }
});
router.afterEach((to, _from, failure) => {
  if (!failure) useWorkspaceStore().setIndependentCanvas(resolvedCanvases.get(to));
});
export default router;
