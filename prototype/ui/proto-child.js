// PROTOTYPE. Forwards ←/→ to the switcher in the parent page.
addEventListener("keydown", e => {
  if (e.target.closest?.("input,textarea,[contenteditable]")) return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") parent.postMessage({ protoKey: e.key }, "*");
});
