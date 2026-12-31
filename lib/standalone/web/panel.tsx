import { useCanvasState, useEffect, useHostTheme, useRef } from "cursor/canvas";

const DATA = /* DATA */ null;
/* CODE */

export default function DesignStudio() {
  const theme = useHostTheme();
  const box = useRef(null);
  const panel = useRef(null);
  const keys = {
    sent: useCanvasState("sent", []), // Messages for AI
    calls: useCanvasState("calls", []), // What the daemon has to do
    asks: useCanvasState("asks", []), // What the panel wants to know
    keep: useCanvasState("keep", {}), // What was open and half written
    touch: useCanvasState("touch", null), // When somebody last did something here
  };
  const now = useRef(keys);
  now.current = keys;
  const color = /(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(theme.text.primary) ?? /#(..)(..)(..)/.exec(theme.text.primary)?.map((part, i) => (i ? parseInt(part, 16) : 0));
  const dark = !color || Number(color[1]) + Number(color[2]) + Number(color[3]) > 380;
  useEffect(() => {
    panel.current = startPanel({
      box: box.current, data: DATA, code: CODE, pages: PAGES, scope: SCOPE, answerKey, installPageFrames, dark,
      saved: Object.fromEntries(Object.entries(keys).map(([name, [value]]) => [name, value])),
      save: (name, value) => now.current[name][1](value),
    });
  }, []);
  useEffect(() => { panel.current?.theme(dark); }, [dark]);
  return <div ref={box} style={{ position: "fixed", inset: 0, overflow: "hidden" }} />;
}
