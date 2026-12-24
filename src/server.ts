import { createApp } from "./app.ts";

// The host tells us which port to use; 3000 is for local runs.
const port = Number(process.env.PORT ?? 3000);

createApp().listen(port, (error) => {
  if (error) throw error;
  console.log(`Listening on port ${port}`);
});
