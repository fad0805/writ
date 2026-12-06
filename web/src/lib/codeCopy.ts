import { createElement } from "react";
import { createRoot } from "react-dom/client";
import type { IconType } from "react-icons";
import { FiCheck, FiCopy } from "react-icons/fi";

function installCopyButton(el: HTMLElement, text: string) {
  if (el.querySelector(".code-copy-btn")) return;
  const btn = document.createElement("button");
  btn.className = "code-copy-btn";
  const root = createRoot(btn);
  const show = (icon: IconType) => root.render(createElement(icon, { size: 14 }));
  show(FiCopy);
  btn.onclick = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      show(FiCheck);
      setTimeout(() => show(FiCopy), 1500);
    } catch {
      show(FiCopy);
    }
  };
  el.appendChild(btn);
}

export function installCodeCopyButtons(container: HTMLElement) {
  if (container.closest(".episode-editor-content")) return;

  container.querySelectorAll("pre").forEach((pre) => {
    const code = pre.querySelector("code");
    installCopyButton(pre, (code || pre).textContent || "");
  });


}
