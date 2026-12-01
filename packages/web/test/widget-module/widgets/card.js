// packages/web/test/widget-module/widgets/src/card.tsx
import { useEffect, useState } from "react";
import { jsx, jsxs } from "react/jsx-runtime";
var nameOf = (value) => typeof value === "string" ? value : value?.item ?? "?";
function Detail(props) {
  const [said, setSaid] = useState("");
  const item = nameOf(props.widget.value);
  return /* @__PURE__ */ jsxs("div", { className: "example-detail", children: [
    /* @__PURE__ */ jsxs("p", { children: [
      "All about ",
      item
    ] }),
    /* @__PURE__ */ jsx(
      "button",
      {
        type: "button",
        onClick: () => {
          props.widget.act("advertise", { item, again: true }).then(
            () => setSaid("written again"),
            (e) => setSaid(e instanceof Error ? e.message : String(e))
          );
        },
        children: "Write again"
      }
    ),
    /* @__PURE__ */ jsx("button", { type: "button", onClick: props.close, children: "Done" }),
    said === "" ? null : /* @__PURE__ */ jsx("output", { children: said })
  ] });
}
function Card(props) {
  if (props.options.fail === true) throw new Error("told to fail");
  const [count, setCount] = useState();
  useEffect(() => {
    let live = true;
    props.read("summary").then(
      (s) => {
        if (live) setCount(s.ads);
      },
      () => {
      }
    );
    return () => {
      live = false;
    };
  }, [props.revision]);
  const item = nameOf(props.value);
  return /* @__PURE__ */ jsxs("span", { className: "example-card", style: { color: props.tokens.accent }, children: [
    /* @__PURE__ */ jsx("strong", { children: item }),
    count === void 0 ? null : /* @__PURE__ */ jsxs("small", { children: [
      " of ",
      count
    ] }),
    " ",
    /* @__PURE__ */ jsxs(
      "button",
      {
        type: "button",
        onClick: () => props.openDialog((close) => /* @__PURE__ */ jsx(Detail, { widget: props, close }), { title: item }),
        children: [
          props.options.open ?? "Open",
          " ",
          item
        ]
      }
    )
  ] });
}
export {
  Card as default
};
