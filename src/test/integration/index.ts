// Runs inside a real VS Code: activates Sky Window, opens its panel and waits
// for a live location and forecast. Started by tools/integration.ps1.
import * as vscode from "vscode";
import type { SkyWindowApi } from "../../extension";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension<SkyWindowApi>("emanuelebartolesi.vscode-skywindow");
  if (!extension) {
    throw new Error("Sky Window is not installed in the test instance");
  }
  const api = await extension.activate();
  const commands = await vscode.commands.getCommands(true);
  for (const id of ["skyWindow.open", "skyWindow.refresh", "skyWindow.setCity"]) {
    if (!commands.includes(id)) {
      throw new Error(`command ${id} is missing`);
    }
  }
  if (process.env.SKYWINDOW_LIST_COMMANDS) {
    const pattern = new RegExp(process.env.SKYWINDOW_LIST_COMMANDS, "i");
    console.log("SKYWINDOW-COMMANDS " + commands.filter((id) => pattern.test(id)).join(" "));
  }
  await vscode.commands.executeCommand("skyWindow.open");

  const started = Date.now();
  while (Date.now() - started < 45000) {
    const state = api.state();
    if (state.wx && api.viewResolved()) {
      break;
    }
    await sleep(500);
  }
  const state = api.state();
  if (!api.viewResolved()) {
    throw new Error("the Sky Window panel never opened");
  }
  if (!state.wx) {
    throw new Error(`no forecast arrived: ${state.fault ?? state.status}`);
  }
  // only the coarse facts, so a log never carries the exact location
  console.log(`SKYWINDOW-OK place found via ${state.place?.src}, ${state.wx.hours.length} hours, ${state.wx.days.length} days, code ${state.wx.code}`);

  // leave it on screen for a while so the window can be captured, if asked
  const hold = Number(process.env.SKYWINDOW_HOLD_MS || 0);
  if (hold > 0) {
    const file = process.env.SKYWINDOW_OPEN;
    if (file) {
      await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
      await vscode.commands.executeCommand("skyWindow.open");
      // size the side bar and the section the way someone would drag them
      await sleep(1500);
      for (let i = 0; i < Number(process.env.SKYWINDOW_WIDER || 0); i++) {
        await vscode.commands.executeCommand("workbench.action.focusSideBar");
        await vscode.commands.executeCommand("workbench.action.increaseViewWidth");
        await sleep(150);
      }
      for (let i = 0; i < Number(process.env.SKYWINDOW_TALLER || 0); i++) {
        await vscode.commands.executeCommand("skyWindow.view.focus");
        await vscode.commands.executeCommand("workbench.action.increaseViewHeight");
        await sleep(150);
      }
    }
    // tell tools/capture.ps1 the window is ready to photograph
    await sleep(2500);
    const ready = process.env.SKYWINDOW_READY_FILE;
    if (ready) {
      require("node:fs").writeFileSync(ready, "ready");
    }
    await sleep(hold);
  }
}
