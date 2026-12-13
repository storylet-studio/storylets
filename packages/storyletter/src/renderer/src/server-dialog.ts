// ---------------------------------------------------------------------------
// The dialogs of the pack exchange: connecting, pushing, and the way out of a
// project the server has not seen the whole of.
//
// Connect to a server is one modal, two fields, and no explanation. It is for
// somebody who was given an address and a code and knows what they mean. There
// is nothing here about what is at the other end, nowhere to go and read about
// it, and nothing to sign up to: an address, a code, Connect.
//
// THE ADDRESS FIELD TAKES EITHER SHAPE, because there are two ways the pair of
// them gets handed over: read out, and typed into the two boxes; or copied
// whole off a screen, in which case the code is already in the text and a
// second box to retype it into is a second thing to get wrong. A pasted link
// fills the code in and pins the certificate it names, and says so in one
// quiet line and no more than that. A bare address is what it always was.
//
// Push is a note and a look at where the project stands, and, when the far end
// has refused with things this change breaks, one tick per break in the far
// end's own words. Nothing here paraphrases a refusal.
//
// On the shell's dialog frame (dialogFrame), like the updater's prompt and the
// shell's own confirm, so all of them wear one panel, one scrim, one actions
// row and the app's own typography rather than a second look invented for one
// dialog. The buttons are the family's `.btn` / `.btn.primary`.
// ---------------------------------------------------------------------------

import { el, labelled } from "@wildwinter/app-shell";
import { dialogFrame } from "@wildwinter/app-shell/dialog";
import { readPairingLink } from "../../shared/api.js";
import type { LeavePromptDto, LeaveSettledDto } from "../../shared/api.js";

export interface ConnectAnswer {
  address: string;
  code: string;
  /** The certificate the address must answer with, out of a pasted link.
   *  Absent when a bare address was typed, which pins nothing. */
  fingerprint?: string;
}

/** The one line the dialog gains, and the whole of the user-visible change. It
 *  appears only when a link named a certificate: there is nothing useful to
 *  say about an address that named none, and a padlock nobody asked for is
 *  chrome rather than information. */
const PINNED_LINE = "Pinned to the server's certificate.";

export interface ConnectOptions {
  /** Filled in when we already know where this is going: the open project's
   *  address, or the one a pack came with. The code is always typed. */
  address?: string;
  /** Offer to forget the key held for the address. Only where there might be
   *  one, which is when an address arrived with the dialog. */
  offerForget?: boolean;
}

/** Show the dialog. Resolves to the answer, to a request to forget an address,
 *  or to null when the author backed out. */
export function askServer(opts: ConnectOptions = {}): Promise<ConnectAnswer | { forget: string } | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (answer: ConnectAnswer | { forget: string } | null): void => {
      if (done) return;
      done = true;
      resolve(answer);
      frame.close();
    };
    const frame = dialogFrame({
      title: "Connect to a server", className: "server-dialog",
      onClose: () => finish(null),   // Esc, or closed by someone else
    });

    const address = el("input", "field insp-input");
    address.type = "text";
    address.value = opts.address ?? "";
    const code = el("input", "field insp-input");
    code.type = "text";

    // Quiet, and hidden until a link says otherwise.
    const pinned = el("p", "server-pin", PINNED_LINE);
    pinned.hidden = true;

    /** The certificate a pasted link named, and the address it named it FOR.
     *  Both, because a fingerprint is a statement about one address and follows
     *  it out of the field: see below. */
    let fingerprint: string | undefined;
    let pinnedFor: string | undefined;

    /**
     * A link pasted into the Address field folds into the two fields.
     *
     * On `input` rather than `paste`, because text arrives by drag, by the
     * middle button and by the menu as well, and a link that only worked when
     * it came from one of them would be the sort of thing nobody reports.
     * Nothing happens unless the text really is a link with a code in it, so
     * an address typed a character at a time is never touched.
     *
     * The code goes in and the person may still edit it: the field is not
     * locked, because a link read off a screen with a code beside it is a
     * situation that happens and this is not the place to argue about it.
     *
     * ...AND THE PIN GOES WHEN THE ADDRESS DOES, which is the half that is
     * easy to leave out (found by driving the dialog: paste a link, then type
     * a different address over it). A fingerprint belongs to one address, and
     * a line still saying "pinned" over an address the link never named would
     * be claiming something about a server nobody has agreed to.
     */
    const fold = (): void => {
      const read = readPairingLink(address.value);
      if (read.code !== undefined) {
        address.value = read.address;
        code.value = read.code;
        fingerprint = read.fingerprint;
        pinnedFor = read.fingerprint === undefined ? undefined : read.address;
      }
      if (address.value.trim() !== pinnedFor) { fingerprint = undefined; pinnedFor = undefined; }
      pinned.hidden = fingerprint === undefined;
    };
    address.addEventListener("input", fold);

    // The shell's captioned field, so this dialog has no look of its own.
    frame.body.append(labelled("Address", address), pinned, labelled("Code", code));

    if (opts.offerForget === true) {
      const forget = el("button", "btn", "Forget this server");
      forget.type = "button";
      forget.addEventListener("click", () => finish({ forget: address.value.trim() }));
      frame.actions.append(forget);
    }
    const cancel = el("button", "btn", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => finish(null));
    const connect = el("button", "btn primary", "Connect");
    connect.type = "button";
    const submit = (): void => {
      const a = address.value.trim();
      const c = code.value.trim();
      if (a === "" || c === "") return;   // both, or nothing to do
      finish({ address: a, code: c, ...(fingerprint !== undefined ? { fingerprint } : {}) });
    };
    connect.addEventListener("click", submit);
    for (const input of [address, code]) {
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    }
    frame.actions.append(cancel, connect);

    frame.open();
    // The code is what an author has in their hand; the address is usually
    // already right when it is there at all.
    queueMicrotask(() => (opts.address ? code : address).focus());
  });
}

// --- Push ---------------------------------------------------------------------

/** One thing the far end says this push would break, and the word it knows it
 *  by. Shown as it stands; ticked, it goes back as an acknowledgement. */
export interface PushBreak {
  key: string;
  message: string;
}

export interface PushOptions {
  /** Where the project stands, in the Server menu's own words. */
  status: string;
  /** The note already typed, so a refusal does not cost the author their note. */
  note?: string;
  /** The far end's refusal, shown above the breaks it named. */
  refusal?: string;
  /** What it named. With any of these, Push is offered only once every one is
   *  ticked: acknowledging is per break, and there is no "all of them" button
   *  because there is no reading them in one. */
  breaks?: readonly PushBreak[];
}

export interface PushAnswer {
  note: string;
  /** The breaks ticked, by the far end's own key. Empty on a first attempt. */
  acknowledge: string[];
}

/** Show the push dialog. Resolves to what to send, or to null when the author
 *  backed out. */
export function askPush(opts: PushOptions): Promise<PushAnswer | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (answer: PushAnswer | null): void => {
      if (done) return;
      done = true;
      resolve(answer);
      frame.close();
    };
    const frame = dialogFrame({
      title: "Push", className: "server-dialog push-dialog",
      onClose: () => finish(null),
    });

    const note = el("input", "field insp-input");
    note.type = "text";
    note.value = opts.note ?? "";

    const body = frame.body;
    body.append(labelled("Note", note));
    const breaks = opts.breaks ?? [];
    const ticks: HTMLInputElement[] = [];
    if (breaks.length > 0) {
      // The refusal first, verbatim, then the things it named: the author reads
      // why before they read what.
      if (opts.refusal !== undefined && opts.refusal !== "") {
        body.append(el("p", "push-refusal", opts.refusal));
      }
      const list = el("div", "push-breaks");
      for (const each of breaks) {
        const tick = el("input", "push-tick");
        tick.type = "checkbox";
        ticks.push(tick);
        const row = el("label", "push-break", tick, el("span", { text: each.message }));
        list.append(row);
      }
      body.append(list, el("p", "push-hint", "Tick each one to push it anyway."));
    }
    // The status is a fact about the project, not a field: it sits under what
    // is being asked, in the same words the Server menu uses.
    body.append(el("p", "push-status", opts.status));

    const cancel = el("button", "btn", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", () => finish(null));
    const push = el("button", "btn primary", "Push");
    push.type = "button";
    const acknowledged = (): boolean => ticks.every((t) => t.checked);
    const reflect = (): void => { push.disabled = !acknowledged(); };
    for (const tick of ticks) tick.addEventListener("change", reflect);
    reflect();
    const submit = (): void => {
      if (!acknowledged()) return;
      finish({
        note: note.value.trim(),
        acknowledge: breaks.filter((_, i) => ticks[i]!.checked).map((b) => b.key),
      });
    };
    push.addEventListener("click", submit);
    note.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    frame.actions.append(cancel, push);

    frame.open();
    queueMicrotask(() => (breaks.length > 0 ? ticks[0]! : note).focus());
  });
}

// --- leaving with edits the server has not seen -------------------------------

/**
 * The way out: push, go anyway, or stay.
 *
 * The app's own dialog rather than the OS's, which is not a matter of taste.
 * Until 2026-09-07 this was a native `showMessageBox` attached to the editor
 * window, and on the close path that window's close had already been deferred:
 * dismissing the sheet let the deferred close through whatever button was
 * clicked, so Cancel closed the window and Push closed it without pushing. It
 * also wore the OS's typography beside two dialogs that wear the app's.
 *
 * Resolves the button INDEX, which is `showMessageBox`'s contract and the
 * updater prompt's: main knows what each index means, and nothing over here
 * has to.
 */
export function askLeave(opts: LeavePromptDto): Promise<number> {
  return new Promise((resolve) => {
    let done = false;
    let guard: ReturnType<typeof setTimeout> | undefined;
    const shut = (): void => {
      if (live?.dlg === frame.dialog) live = undefined;
      if (guard !== undefined) clearTimeout(guard);
      frame.close();
    };
    // The status line is the headline, as it is on the push dialog: where the
    // project stands is the whole reason the question is being asked, and it
    // NAMES the project, because the moment it is asked is the moment a second
    // one is arriving.
    const frame = dialogFrame({
      title: opts.message, className: "server-dialog leave-dialog",
      // Esc is Cancel, not a fourth answer: main is waiting on an index. Any
      // other way out (closed by someone else) reads the same.
      onClose: () => { shut(); finish(opts.cancelId); },
    });
    const title = frame.dialog.querySelector(".shell-dialog-title")!;
    const body = frame.body;
    body.append(el("div", "confirm-body", opts.detail));
    const actions = frame.actions;
    const finish = (index: number): void => {
      if (done) return;
      done = true;
      // THE DIALOG STAYS UP. A push takes as long as the far end takes, and the
      // person who pressed Push to server is owed the sight of it landing, so
      // main answers this dialog rather than the click doing it: it turns into
      // "Pushed as revision N", or it is taken down with nothing to say. The
      // buttons go at once, because they have been used, and the close button in
      // the corner with them: there is no longer anything to answer.
      actions.remove();
      frame.dialog.querySelector(".shell-dialog-close")?.remove();
      // ...and if main never speaks again, it goes anyway. A modal nobody can
      // dismiss is worse than a dialog that closed a moment early.
      guard = setTimeout(shut, HOLD_LIMIT);
      resolve(index);
    };

    opts.buttons.forEach((label, i) => {
      // The way out reads as the quiet one, the default as the affirmative:
      // the pairing every other confirm in the app uses.
      const button = el("button", i === opts.defaultId ? "btn primary" : "btn", label);
      button.type = "button";
      button.addEventListener("click", () => finish(i));
      actions.append(button);
      if (i === opts.defaultId) queueMicrotask(() => button.focus());
    });

    live = {
      dlg: frame.dialog,
      settle: (message) => {
        title.textContent = message;
        body.remove();
      },
      shut,
    };
    frame.open();
  });
}

/** The dialog waiting on main's last word, when there is one up. */
let live: { dlg: HTMLDialogElement; settle: (message: string) => void; shut: () => void } | undefined;

/** How long a dialog waits for main before it takes itself down. Longer than a
 *  push can take, because while a push is running this dialog IS the sign that
 *  something is happening. */
const HOLD_LIMIT = 60_000;

/**
 * Main's last word on the prompt it asked.
 *
 * With a message the dialog turns into it - no buttons, held for the beat main
 * is holding too - and without one it simply goes: cancelled, left, or refused,
 * where the refusal has its own prompt to follow. A renderer with nothing up
 * (main fell back to the native box) has nothing to do.
 */
export function settleLeave(opts: LeaveSettledDto): void {
  const held = live;
  if (held === undefined) return;
  if (opts.message === undefined || opts.message === "") { held.shut(); return; }
  held.settle(opts.message);
  setTimeout(() => held.shut(), Math.max(0, opts.holdMs));
}
