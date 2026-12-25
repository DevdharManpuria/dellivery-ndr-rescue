// The start page: sends the card, then opens the chat it gets back.
const card = document.querySelector<HTMLFormElement>("#card")!;
const button = card.querySelector("button")!;
const problem = card.querySelector<HTMLElement>(".problem")!;

card.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  setBusy(true);
  problem.textContent = "";
  try {
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(card))),
    });
    const { id, error } = (await res.json()) as { id?: string; error?: string };
    if (id) return location.assign(`/chat/${id}`);
    problem.textContent = error ?? "That did not work. Try again.";
  } catch {
    problem.textContent = "We could not reach the server. Check your connection, then try again.";
  }
  setBusy(false);
});

function setBusy(isBusy: boolean): void {
  button.disabled = isBusy;
  button.textContent = isBusy ? "Opening the chat" : "Open the chat";
}

// The browser's back button can bring this page back exactly as we left it.
addEventListener("pageshow", () => setBusy(false));

export {};
