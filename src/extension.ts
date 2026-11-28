import * as vscode from "vscode";
import { SkyService, SkyState } from "./service";
import { compass, condition, degrees, emoji, isDayAt, Weather } from "./weather";

const VIEW_ID = "skyWindow.view";

/** What activate() hands back: used by the integration test. */
export interface SkyWindowApi {
  state(): SkyState;
  viewResolved(): boolean;
}

export function activate(context: vscode.ExtensionContext): SkyWindowApi {
  const service = new SkyService(context);
  const view = new SkyViewProvider(context.extensionUri, service);
  const status = new SkyStatusBar(service);

  context.subscriptions.push(
    service,
    status,
    vscode.window.registerWebviewViewProvider(VIEW_ID, view),
    vscode.commands.registerCommand("skyWindow.open", () => vscode.commands.executeCommand(`${VIEW_ID}.focus`)),
    vscode.commands.registerCommand("skyWindow.refresh", () => service.refresh()),
    vscode.commands.registerCommand("skyWindow.setCity", () => setCity()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("skyWindow.location")) {
        service.refresh(true);
      } else if (event.affectsConfiguration("skyWindow.units")) {
        service.refresh();
      }
      if (event.affectsConfiguration("skyWindow")) {
        view.post();
        status.update();
      }
    }),
  );
  service.start();
  return { state: () => service.state, viewResolved: () => view.resolved };
}

export function deactivate(): void {
  // everything is disposed through context.subscriptions
}

async function setCity(): Promise<void> {
  const config = vscode.workspace.getConfiguration("skyWindow");
  const city = await vscode.window.showInputBox({
    title: "Sky Window: Set City",
    prompt: "The city to show the sky for. Leave it empty to find the location from your IP address.",
    value: config.get<string>("location.city", ""),
    placeHolder: "Amsterdam",
  });
  if (city === undefined) {
    return;
  }
  await config.update("location.city", city.trim(), vscode.ConfigurationTarget.Global);
}

function settings() {
  const config = vscode.workspace.getConfiguration("skyWindow");
  return {
    lights: config.get<boolean>("caseLights", true),
    animate: config.get<boolean>("animation", true),
  };
}

// ---------------------------------------------------------------- the side panel

class SkyViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  resolved = false;

  constructor(private readonly extensionUri: vscode.Uri, private readonly service: SkyService) {
    service.onDidChange(() => this.post());
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.resolved = true;
    const media = vscode.Uri.joinPath(this.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.html(view.webview, media);
    view.webview.onDidReceiveMessage((message) => {
      if (message?.type === "ready") {
        this.post();
      }
    });
    view.onDidDispose(() => (this.view = undefined));
  }

  post(): void {
    if (!this.view) {
      return;
    }
    const state: SkyState = this.service.state;
    void this.view.webview.postMessage({
      type: "state",
      place: state.place && { city: state.place.city, cc: state.place.cc, src: state.place.src },
      wx: state.wx,
      fault: state.fault,
      pending: state.pending,
      status: state.status,
      ...settings(),
    });
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, file));
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link href="${uri("skywindow.css")}" rel="stylesheet">
  <title>Sky Window</title>
</head>
<body>
  <div id="window" class="window" title="Click to see the next forecast"><canvas id="sky" aria-label="The sky outside, with the weather and forecast"></canvas></div>
  <p id="footer" class="footer"></p>
  <script nonce="${nonce}" src="${uri("skywindow.js")}"></script>
</body>
</html>`;
  }
}

// ---------------------------------------------------------------- the status bar

class SkyStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem("skyWindow.status", vscode.StatusBarAlignment.Right, 100);
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly service: SkyService) {
    this.item.name = "Sky Window";
    this.item.command = "skyWindow.open";
    service.onDidChange(() => this.update());
    // day turns to night (and the hour labels move on) without new data
    this.timer = setInterval(() => this.update(), 60 * 1000);
    this.update();
  }

  update(): void {
    const config = vscode.workspace.getConfiguration("skyWindow");
    if (!config.get<boolean>("statusBar.enabled", true)) {
      this.item.hide();
      return;
    }
    const state = this.service.state;
    const wx = state.wx;
    if (!wx) {
      this.item.text = state.fault ? "$(cloud) Sky Window" : "$(loading~spin) Sky Window";
      this.item.tooltip = state.status;
      this.item.show();
      return;
    }
    const t = Date.now() / 1000;
    const day = isDayAt(wx, t);
    const words = condition(wx.code, day);
    const showCondition = config.get<boolean>("statusBar.showCondition", true);
    this.item.text = `${emoji(wx.code, day)} ${degrees(wx.t)}°${showCondition ? " " + words : ""}`;
    this.item.tooltip = this.tooltip(state, wx, t, words);
    this.item.accessibilityInformation = { label: `${words}, ${degrees(wx.t)} degrees${state.place?.city ? " in " + state.place.city : ""}` };
    this.item.show();
  }

  private tooltip(state: SkyState, wx: Weather, t: number, words: string): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    const clock = (epoch: number) => {
      const d = new Date((epoch + wx.offset) * 1000);
      return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    };
    const speed = wx.imperial ? "mph" : "km/h";
    const where = state.place?.city ? ` in ${state.place.city}` : "";
    md.appendMarkdown(`**${emoji(wx.code, isDayAt(wx, t))} ${words}${where}**\n\n`);
    md.appendMarkdown(`${degrees(wx.t)}°, feels ${degrees(wx.feels)}° · wind ${Math.round(wx.wind)} ${speed} ${compass(wx.dir)} · humidity ${Math.round(wx.rh)}%\n\n`);
    const today = wx.days[0];
    if (today) {
      const next = wx.days.flatMap((d) => [["Sunrise", d[4]], ["Sunset", d[5]]] as [string, number][]).find(([, when]) => when > t);
      md.appendMarkdown(`Today ${degrees(today[1])}° / ${degrees(today[2])}°${next ? ` · ${next[0].toLowerCase()} ${clock(next[1])}` : ""}\n\n`);
    }
    const hours = wx.hours.filter((h) => h[0] + 3600 > t).filter((_, i) => i % 2 === 0).slice(0, 6);
    if (hours.length) {
      md.appendMarkdown(`| ${hours.map((h, i) => (i === 0 ? "Now" : clock(h[0]).slice(0, 2))).join(" | ")} |\n`);
      md.appendMarkdown(`|${hours.map(() => ":-:").join("|")}|\n`);
      md.appendMarkdown(`| ${hours.map((h) => `${emoji(h[3], isDayAt(wx, h[0] + 1800))} ${degrees(h[1])}°`).join(" | ")} |\n`);
      md.appendMarkdown(`| ${hours.map((h) => (h[2] >= 30 ? `${h[2]}%` : " ")).join(" | ")} |\n\n`);
    }
    const tomorrow = wx.days[1];
    if (tomorrow) {
      md.appendMarkdown(`Tomorrow: ${emoji(tomorrow[0], true)} ${condition(tomorrow[0], true)}, ${degrees(tomorrow[1])}° / ${degrees(tomorrow[2])}°${tomorrow[3] >= 20 ? `, rain ${tomorrow[3]}%` : ""}\n\n`);
    }
    if (state.fault) {
      md.appendMarkdown(`$(warning) ${state.fault}. Showing the reading from ${clock(wx.fetched)}.\n\n`);
    }
    md.appendMarkdown(`---\n\nClick to open Sky Window · weather by Open-Meteo`);
    return md;
  }

  dispose(): void {
    clearInterval(this.timer);
    this.item.dispose();
  }
}
