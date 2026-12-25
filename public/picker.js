// Native buttons keep their normal keyboard and touch behavior. Arrow keys
// provide a shortcut from the filter through a long list of results.
export function picker(input, list, refresh) {
  input.setAttribute("aria-controls", list.id);
  input.oninput = refresh;
  function keyboard(event) {
    const buttons = [...list.querySelectorAll("button")];
    const index = buttons.indexOf(event.target);
    switch (event.key) {
      case "ArrowDown":
        buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
        break;
      case "ArrowUp":
        (buttons[index - 1] ?? input).focus();
        break;
      case "Enter":
        if (event.target !== input) return;
        buttons[0]?.click();
        break;
      case "Escape":
        input.value = "";
        refresh();
        input.focus();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
  input.onkeydown = keyboard;
  list.onkeydown = keyboard;
}
