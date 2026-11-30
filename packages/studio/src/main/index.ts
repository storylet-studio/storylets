// ---------------------------------------------------------------------------
// Main process: the composition root. It makes the editor window and holds the
// open project, builds each domain with what that domain needs, and registers
// their handlers. The domains themselves are elsewhere: the write path and the
// edits in mutate/, what the pages read in read/, the bridge's handlers in
// ipc/, the pack exchange in exchange.ts, the windows and the app's lifecycle
// in windows.ts and lifecycle.ts. All fs, ops and VC work happens in main; the
// renderer sees only the typed contract in shared/api.ts. Hardened
// webPreferences (contextIsolation + sandbox), one preload bridge, quit when
// all windows close (no window-less process).
// ---------------------------------------------------------------------------

import { BrowserWindow, app, safeStorage } from "electron";
import type { ToolWindows } from "@wildwinter/app-shell/tool-window";
import { createProjectSession } from "@wildwinter/app-shell/session";
import { configureUpdater, startBackgroundUpdateCheck } from "@wildwinter/app-shell/updater";
import { registerCommandPalette } from "@wildwinter/app-shell/palette-main";
import { registerWhatsNew } from "@wildwinter/app-shell/whats-new-main";
import { guardAllWindows } from "@wildwinter/app-shell/window-guard";
import { createWindowPrompt } from "@wildwinter/app-shell/prompt-main";
import { clearParseCache } from "@storylet-studio/compiler";
import { clearCanonicalCache, countClashes } from "@storylet-studio/ops";
import { StudioStore } from "./store.js";
import type { SecretCodec } from "./store.js";
import { refreshMenu } from "./menu.js";
import { forgetShardHashes, menuState } from "./remote.js";
import { openProject, openResult } from "./project.js";
import type { ProjectSession } from "./project.js";
import { setProjectWrittenListener } from "./mutate/write-path.js";
import { setHistoryListener } from "./history.js";
import type { MainContext, ToolName } from "./context.js";
import { createJobs } from "./jobs.js";
import { registerAssetScheme, serveAssets, sweepOrphanAssets } from "./assets.js";
import { createLiveLinkHost } from "./live-link-host.js";
import { createExchange } from "./exchange.js";
import { createLaunch } from "./launch-host.js";
import { reopenOnActivate, startLifecycle } from "./lifecycle.js";
import { createEditorFlush, createEditorWindow, defineWindows } from "./windows.js";
import { createCoverage } from "./ipc/coverage.js";
import { createWindowsIpc } from "./ipc/windows.js";
import { createViewHost } from "./ipc/views.js";
import { registerAll } from "./ipc/index.js";
import { electronIpc } from "./ipc/registrar.js";
import type { OpenResult } from "../shared/api.js";

registerAssetScheme();

// Every window stays on the page it loaded, opens no other window and attaches
// no webview (the family's window hardening, patterkit
// design/family-parity-2026-10.md item 12). Nothing it refuses is opened in the
// browser instead: the only addresses that leave the app are the About links,
// by their own allow-list (ipc/state.ts).
guardAllWindows(app);

// Opt-in remote debugging, for verifying a build without a person at the
// keyboard: with it on, the renderer can be inspected and driven over the
// devtools protocol on localhost. Off unless asked for, because it is a port
// into the app and no ordinary dev run needs one.
if (process.env["STORYLETTER_DEBUG_PORT"] !== undefined) {
  app.commandLine.appendSwitch("remote-debugging-port", process.env["STORYLETTER_DEBUG_PORT"]);
}

/**
 * Where a paired key is held at rest: the OS's own store where there is one.
 *
 * `safeStorage` is the keychain on macOS, DPAPI on Windows, and the desktop's
 * secret service on Linux; where none of them answers it says so, and the key
 * sits in the settings file as it would have anyway. Nothing here fails
 * because of it: a key that cannot be unsealed reads as no key, and the author
 * is offered the dialog rather than a call that would be refused.
 */
function osSecret(): SecretCodec {
  return {
    seal: (plain) => (safeStorage.isEncryptionAvailable()
      ? `sealed:${safeStorage.encryptString(plain).toString("base64")}`
      : plain),
    unseal: (sealed) => {
      if (!sealed.startsWith("sealed:")) return sealed;
      try {
        return safeStorage.decryptString(Buffer.from(sealed.slice("sealed:".length), "base64"));
      } catch {
        return undefined;
      }
    },
  };
}

// --- what the root holds ---------------------------------------------------------

/** The editor window, while it exists. */
let window: BrowserWindow | undefined;
/** The app's settings, built at whenReady. */
let store: StudioStore;
/** The four tool windows, as rows of the shell's table (windows.ts). Built at
 *  whenReady, once the store exists to read their remembered bounds from; read
 *  through `windows.get(name)` rather than held by name. */
let windows: ToolWindows<ToolName>;
/** A mirror of `projects.current()`, refreshed at the one moment it can change. */
let session: ProjectSession | undefined;
/** The editor has a deck in focus, so New Card has somewhere to put a card.
 *  The renderer says so (`setDeckFocused`); main cannot see the editor's page. */
let deckFocused = false;
/** Whether the menu last drew Show Scene in Patterpad (see `noteProjectWritten`). */
let shownPatter = false;
/** What Edit > Undo and Redo last named ("Rename deck"), so a history change rebuilds the menu only when the
 *  step it names has changed (see `noteHistory`). */
let shownUndo: { undo?: string; redo?: string } = {};
/** How many clashes File > Resolve Clashes… last counted, so a write rebuilds the menu only when that moved. */
let shownClashes = 0;

const jobs = createJobs();
const flush = createEditorFlush(() => window);
// Main's questions, asked in the editor (app-shell's window prompt, as Patterpad asks): the renderer draws
// them with `promptDialog`, through the preload's `onPrompt`.
const windowPrompt = createWindowPrompt({ window: () => window });

/** What every domain reads through. */
const ctx: MainContext = {
  session: () => session,
  editor: () => window,
  store: () => store,
  ask: (prompt) => windowPrompt.ask(prompt),
  windows: () => windows,
  menu: () => menu(),
  openAt: (path) => openAt(path),
  flushEditor: () => flush.flush(),
  runJob: jobs.run,
};

const live = createLiveLinkHost(ctx);
const exchange = createExchange({ ...ctx, schedulePush: () => live.schedulePush(), noteProjectWritten: () => noteProjectWritten() });
const coverage = createCoverage(ctx, jobs.host);
const launch = createLaunch(ctx, exchange);
const lifecycle = startLifecycle({
  session: () => session,
  launch,
  mayLeaveProject: (act) => exchange.mayLeaveProject(act),
  sweep: sweepOrphanAssets,
});
// The project's view extensions: Add Extension..., their installs, and a window per view (ipc/views.ts).
const views = createViewHost(ctx);
const tools = createWindowsIpc({
  ...ctx, coverage, allowBoardClose: () => lifecycle.allowBoardClose(), editorFlushed: () => flush.flushed(),
  rescueViews: () => views.rescue(),
});

// --- the menu, and the window's title -------------------------------------------

/** Is the open project paired with a Patter project (its `patter`)? Show Scene in Patterpad
 *  shows only then, and the menu is rebuilt when a write changes the answer. */
const patterPaired = (): boolean => session?.loaded.source?.project.patter !== undefined;

const menu = (): void => {
  const server = exchange.standing();
  refreshMenu(window, store.get(), live.isOn(), menuState(
    server.remote, server.keyed, server.standing?.edits ?? 0, server.head,
  ), shownPatter = patterPaired(), {
    open: session !== undefined, deckFocused: session !== undefined && deckFocused,
    ...(shownUndo = undoLabels()),
    clashes: shownClashes = clashesNow(),
    views: {
      items: views.offered().map((v) => ({
        extension: v.extension, extensionName: v.extensionName, view: v.view, name: v.name,
        ...(v.choice.installed === null ? { why: v.choice.why ?? `${v.extensionName} isn't installed on this machine.` } : {}),
      })),
      isView: (win) => views.isView(win),
    },
  });
  exchange.retitle(server.remote, server.standing);
};

/** The steps Edit > Undo and Redo would take now, named as Patterpad's are ("Undo Rename deck"); plain
 *  Undo and Redo with nothing to take, or no project. */
function undoLabels(): { undo?: string; redo?: string } {
  const undo = session?.history.undoLabel;
  const redo = session?.history.redoLabel;
  return { ...(undo ? { undo } : {}), ...(redo ? { redo } : {}) };
}

/** The clashes a merge left in the open project (step 6, Q21). */
const clashesNow = (): number => (session !== undefined ? countClashes(session.loaded.files) : 0);

/** The history changed: the menu is rebuilt only when the step Undo or Redo names did, since typing into one
 *  field records a step on every save. */
function noteHistory(): void {
  const next = undoLabels();
  if (next.undo === shownUndo.undo && next.redo === shownUndo.redo) return;
  menu();
}

/** After every write that lands - a commit, an undo, a redo - the count may
 *  have moved. Compared rather than rebuilt blindly, because a write happens on
 *  every autosave and a menu rebuild does not belong on that path. */
function noteProjectWritten(): void {
  // An undone Add Extension... takes its views with it: worked out again, and drawn only when they changed.
  void views.refresh();
  if (!exchange.countMoved() && patterPaired() === shownPatter && clashesNow() === shownClashes) return;
  menu();
}

// --- the open project ------------------------------------------------------------

/**
 * Opening a project: the shell's sequence. The four tool windows register
 * themselves as satellites when their table is built (defineToolWindows), so
 * none of them can be forgotten.
 *
 * The shell (0.14.0) owns the order - open, forget on failure, close the
 * outgoing one, record the root, invalidate the satellites, rebuild the menu -
 * because both apps had written it and each had left a window out. Ours was the
 * Find window, which went on listing the previous project's cards until it next
 * took focus.
 */
const projects = createProjectSession<ProjectSession, OpenResult>({
  // Read through, not captured: `store` is built at whenReady, after this.
  store: {
    get: () => store.get(),
    touchProject: (path, name) => store.touchProject(path, name),
    forgetProject: (path) => store.forgetProject(path),
    clearLastProject: () => store.clearLastProject(),
  },
  open: (path) => {
    const result = openProject(path);
    if ("error" in result) return result;
    return {
      session: result.session,
      root: result.session.loaded.dir,
      // What the project calls itself, so Open Recent and the welcome screen can
      // name it rather than deriving a label from the folder (app-shell 0.25.0).
      // Returned rather than written to the store here: the session is the thing
      // that just opened it, so it records the name with the path in one go
      // (0.27.0, which closed the two-call dance this used to need).
      ...(result.session.loaded.source !== undefined
        ? { name: result.session.loaded.source.project.project.name }
        : {}),
      reply: openResult(result.session, result.problems),
    };
  },
  // The outgoing project's undo chain dies here, so its orphans can go with it.
  // The hook also drops main's own cross-IPC caches that describe the outgoing
  // project (the Patter side's close-hook lesson: the shell cannot know what a
  // host caches, and a stale pending merge would pass mergeCommit's session
  // guard against the WRONG project after a switch).
  close: (ending) => { sweepOrphanAssets(ending); exchange.dropPendingMerge(); tools.dropSearchSeed(); },
  refreshMenu: () => menu(),
});

/** Both shard caches, dropped together.
 *
 *  The compiler's parse cache and ops' canonical-form cache are each keyed by
 *  shard path and validated by exact text, so they are bounded by ONE project
 *  and never go stale. A CLI run therefore never needs this. The editor is the
 *  host they were written for and it opens many projects in a session, so
 *  without this every project ever opened stays in memory: `clearParseCache`
 *  existed for exactly this and had no caller anywhere until now. */
function dropShardCaches(): void {
  clearParseCache();
  clearCanonicalCache();
  forgetShardHashes();
}

function openAt(path: string): OpenResult | { error: string } {
  // Before the new project's shards land, so the outgoing project's entries go
  // rather than accumulating across a session of switching.
  dropShardCaches();
  // EVERY PIECE OF SERVER STATE GOES WITH THE PROJECT IT DESCRIBES (2026-09-07).
  // A head learned in the background and a count last drawn are facts about the
  // project being left; keeping them meant the window said where the OLD project
  // stood while the new one was on screen.
  exchange.forget();
  const reply = projects.openAt(path);
  session = projects.current();
  deckFocused = false;   // the editor says again once it lands on a deck
  // A view shows the project it was opened on: they close with it, and the new project's are worked out.
  views.closeAll();
  void views.refresh();
  // ...and the menu the shell rebuilt DURING that open described the old project
  // too, because this mirror only becomes true on the line above. Drawn again
  // here, from the project that is actually open.
  menu();
  // A project that came from a server: ask in the background where the server
  // has got to. A no-op otherwise.
  exchange.refreshHead();
  return reply;
}

/** Close Project: the shell's teardown, then everything that hangs off the
 *  project. Live Link is a project facility: with no project there is nothing
 *  to serve, so the server stops (a project SWITCH deliberately keeps it - the
 *  running game follows the editor across builds via the re-hello), and a push
 *  still waiting would compile a project that is no longer open. The menu
 *  rebuild puts the Play > Live Link tick back in step. */
function closeProject(): void {
  projects.closeCurrent();
  session = undefined;
  deckFocused = false;
  dropShardCaches();
  for (const w of windows.all()) w.close();
  views.closeAll();
  void views.refresh();
  live.stop();
  menu();
}

function createWindow(): void {
  window = createEditorWindow({
    close: (event) => { if (window !== undefined) lifecycle.editorClose(event, window); },
    // Closing the editor closes the live link.
    closed: () => { window = undefined; live.stop(); },
  });
}

void app.whenReady().then(() => {
  store = new StudioStore(app.getPath("userData"), osSecret());
  // Review Feedback and Show Resolved Comments start off, as Patterpad's do.
  store.resetReviewToggles();
  windows = defineWindows({
    store, editor: () => window, addSatellite: projects.addSatellite, jobs: jobs.host,
    forgetLinkFocus: () => tools.forgetLinkFocus(), forgetFieldsState: () => tools.forgetFieldsState(), coverage, guardBoardClose: (win) => lifecycle.guardBoardClose(win),
  });
  serveAssets(() => session);
  registerAll(electronIpc, {
    ...ctx,
    mayLeaveProject: (act) => exchange.mayLeaveProject(act),
    isKnownPath: (path) => projects.isKnownPath(path),
    closeProject,
    setDeckFocused: (on) => {
      if (deckFocused === on) return false;
      deckFocused = on;
      return true;
    },
    published: () => live.published(),
    hosts: [exchange, live, coverage, launch, tools, views],
  });
  // Live Link: every saved edit reaches a connected game. And the unpushed
  // count may have moved with it, which the menu and the title say.
  setProjectWrittenListener(() => { live.schedulePush(); noteProjectWritten(); });
  // Edit > Undo and Redo name their step, so a step recorded, undone, redone or dropped may change them.
  setHistoryListener(() => noteHistory());
  registerCommandPalette();   // Cmd+K reads the live menu and runs what it picks
  // What's New after an update: the version that last ran, and the tickbox. A machine with a recent project
  // ran Storyletter before What's New began counting, so it hears about this version.
  registerWhatsNew({
    version: app.getVersion(),
    read: () => store.whatsNew(),
    write: (patch) => store.setWhatsNew(patch),
    existing: store.hasRecents(),
  });
  createWindow();
  menu();
  // Auto-update. `configureUpdater` FIRST, or every prompt is addressed to "This
  // app" and hung off whatever window happened to be focused (Patterpad's note,
  // and the reason the order is written down rather than assumed). The EDITOR
  // first, as Patterpad orders it: only the editor answers the prompt, so one
  // sent to the Board or Find in front waited five minutes and answered
  // itself (review 2026-10, item 10).
  configureUpdater({
    appName: "Storyletter",
    activeWindow: () => (window && !window.isDestroyed() ? window : null) ?? BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null,
    // macOS installs an update only if the same Apple team signed it. Copies signed by the team
    // Storyletter used until the end of 2026 can't install a later release, so they open the download page.
    manualUpdate: { retiredMacTeams: ["A7HXMLK272"], downloadUrl: "https://storylets.dev/download/" },
  });
  // Let the window settle before the first check, then every six hours. The delay
  // is not cosmetic: the renderer registers its four updater handlers at boot, and
  // a prompt that arrives before them waits 300 seconds and then answers itself.
  setTimeout(startBackgroundUpdateCheck, 10_000);
  setInterval(startBackgroundUpdateCheck, 6 * 60 * 60 * 1000);
  reopenOnActivate(createWindow);
});
