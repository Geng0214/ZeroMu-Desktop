import { dlopen, ptr } from "bun:ffi";
import type { BrowserWindow } from "electrobun/main";

export default function createWindowsTitleBar(window: BrowserWindow) {
  try {
    const dwm = dlopen("dwmapi.dll", {
      DwmSetWindowAttribute: { args: ["ptr", "u32", "ptr", "u32"], returns: "i32" },
    });
    const handle = window.ptr;
    window.on("close", () => dwm.close());

    return (dark: boolean) => {
      const value = new Uint32Array(1);
      const setAttribute = (attribute: number, data: number) => {
        value[0] = data;
        dwm.symbols.DwmSetWindowAttribute(handle, attribute, ptr(value), value.byteLength);
      };
      // ACT: 20 是深色原生窗口控件，35/36 是 Windows 11 的标题栏和文字色；旧系统保留其支持的属性。
      setAttribute(20, Number(dark));
      // COLORREF 为 0x00BBGGRR，与 indexTheme.scss 的页面背景和正文色一致。
      setAttribute(35, dark ? 0x1c1a19 : 0xf9f7f6);
      setAttribute(36, dark ? 0xf3f0ee : 0x2b2522);
    };
  } catch (error) {
    console.error("无法设置 Windows 标题栏主题：", error);
  }
}
