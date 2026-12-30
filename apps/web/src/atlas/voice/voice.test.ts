// [Atlas] A39 : le saut de 10 s, le double Alt gauche, le son de l'orbe, la fin d'une phrase et le tour de parole.
import { readAloudSpeech } from "@t3tools/shared/read-aloud";
import { describe, expect, it } from "vite-plus/test";

import { createConversation, nextStep, type Line } from "./conversation";
import { answerDoubleAlt, leadDoubleAlt, onDoubleAlt } from "./doubleAlt";
import { createEar } from "./ear";
import { BANDS } from "./orb/painter";
import { skipTarget } from "./skip";
import { bandsOf } from "./sound";

describe("skipTarget", () => {
  const markdown = `# Titre\n\n${"Une phrase **assez** longue pour être lue. ".repeat(30)}`;
  const speech = readAloudSpeech(markdown, true);

  it("avance puis revient au même endroit", () => {
    const from = markdown.indexOf("longue", 400);
    const later = skipTarget(speech, from, 10)!;
    expect(later).toBeGreaterThan(from + 150);
    expect(Math.abs(skipTarget(speech, later, -10)! - from)).toBeLessThanOrEqual(2);
  });
  it("recommence au début, et finit une fois la fin passée", () => {
    expect(skipTarget(speech, 40, -10)).toBe(markdown.indexOf("Titre"));
    expect(skipTarget(speech, markdown.length - 20, 10)).toBeNull();
  });
});

describe("onDoubleAlt", () => {
  const count = (
    keys: ReadonlyArray<readonly [type: string, at: number, code?: string | undefined]>,
  ) => {
    const view = new EventTarget();
    let calls = 0;
    const stop = onDoubleAlt(view as Window, () => calls++);
    for (const [type, at, code = "AltLeft"] of keys)
      view.dispatchEvent(
        Object.defineProperty(Object.assign(new Event(type), { code }), "timeStamp", { value: at }),
      );
    stop();
    return calls;
  };
  const tap = (at: number, code?: string) =>
    [
      ["keydown", at, code],
      ["keyup", at + 80, code],
    ] as const;

  it("répond à deux appuis brefs, et une fois sur trois ou quatre", () => {
    expect(count([...tap(0), ...tap(200)])).toBe(1);
    expect(count([...tap(0), ...tap(200), ...tap(400)])).toBe(1);
    expect(count([...tap(0), ...tap(200), ...tap(400), ...tap(600)])).toBe(2);
  });
  it("ignore AltGr, un appui long, deux appuis éloignés et une combinaison", () => {
    expect(count([...tap(0, "AltRight"), ...tap(200, "AltRight")])).toBe(0);
    expect(count([["keydown", 0], ["keyup", 900], ...tap(1000)])).toBe(0);
    expect(count([...tap(0), ...tap(900)])).toBe(0);
    expect(count([...tap(0), ["keydown", 200], ["keydown", 220, "Tab"], ["keyup", 260]])).toBe(0);
    expect(count([...tap(0), ["blur", 150], ...tap(200)])).toBe(0);
  });
  it("laisse répondre la dernière session qui a eu la main, dans chaque fenêtre", () => {
    const [main, popOut] = [new EventTarget() as Window, new EventTarget() as Window];
    const answered: string[] = [];
    const [left, right, alone] = ["gauche", "droite", "à part"].map(
      (name) => () => void answered.push(name),
    ) as [() => void, () => void, () => void];
    const stopLeft = answerDoubleAlt(main, left);
    const stops = [answerDoubleAlt(main, right), answerDoubleAlt(popOut, alone)];
    const double = (view: Window) => {
      for (const [type, at] of [...tap(0), ...tap(200)])
        view.dispatchEvent(
          Object.defineProperty(Object.assign(new Event(type), { code: "AltLeft" }), "timeStamp", {
            value: at,
          }),
        );
    };
    double(main);
    leadDoubleAlt(right);
    leadDoubleAlt(alone);
    double(main);
    double(popOut);
    leadDoubleAlt(left);
    stopLeft();
    double(main);
    for (const stop of stops) stop();
    double(main);
    expect(answered).toEqual(["gauche", "droite", "à part", "droite"]);
  });
});

describe("bandsOf", () => {
  const step = 48_000 / 2048;
  const bandsFor = (hertz: number | null, decibels: number) => {
    const spectrum = new Float32Array(1024).fill(-120);
    if (hertz !== null) spectrum[Math.round(hertz / step)] = decibels;
    const bands = new Float32Array(BANDS);
    bandsOf(spectrum, step, bands);
    return [...bands];
  };

  it("montre un son grave d'un côté et un aigu de l'autre, et rien dans le silence", () => {
    const low = bandsFor(200, -30);
    const high = bandsFor(5000, -30);
    expect(low.indexOf(Math.max(...low))).toBeLessThan(8);
    expect(high.indexOf(Math.max(...high))).toBeGreaterThan(26);
    expect(Math.max(...bandsFor(null, 0))).toBe(0);
    bandsOf(new Float32Array(1024).fill(-Infinity), step, new Float32Array(BANDS));
  });
});

describe("createEar", () => {
  /** Des secondes d'un même niveau, à la suite ; renvoie la seconde où l'oreille répond, et quoi. */
  const hear = (...parts: ReadonlyArray<readonly [level: number, seconds: number]>) => {
    const listen = createEar()();
    let at = 0;
    for (const [level, seconds] of parts)
      for (let step = 0; step < seconds * 20; step++) {
        at++;
        const heard = listen(level);
        if (heard !== "wait") return [heard, at / 20] as const;
      }
    return null;
  };

  it("finit deux secondes après la voix, pas pendant une hésitation", () => {
    expect(hear([0.01, 1], [0.3, 3], [0.01, 1.5], [0.3, 1], [0.01, 5])).toEqual(["end", 8.5]);
    // Un ventilateur couvre le silence.
    expect(hear([0.08, 30], [0.4, 3], [0.08, 5])?.[0]).toBe("end");
  });
  it("ne prend pas un clic pour une voix, et part au bout de deux minutes", () => {
    expect(hear([0.01, 1], [0.5, 0.05], [0.01, 5], [0.5, 0.05], [0.01, 5])).toBeNull();
    expect(hear([0.01, 130])).toEqual(["nobody", 120]);
  });
});

describe("nextStep", () => {
  const say = (id: string, role: Line["role"], isStreaming = false): Line => ({
    id,
    itemId: id,
    role,
    isStreaming,
  });
  const quiet = {
    stage: "idle",
    phase: "idle",
    errorCode: undefined,
    sendPending: false,
    isReading: false,
    isWorking: false,
    isAsking: false,
  } as const;
  const old = [say("1", "user"), say("2", "assistant")];

  it("écoute, attend l'agent, lit ses réponses dans l'ordre, puis écoute encore", () => {
    const talk = createConversation("t");
    expect(nextStep(talk, { ...quiet, lines: old })).toEqual({ do: "listen", inMs: 500 });
    expect(
      nextStep(talk, { ...quiet, stage: "listening", phase: "recording", lines: old }),
    ).toBeNull();
    const sending = { ...quiet, sendPending: true, lines: old };
    expect(nextStep(talk, { ...sending, stage: "listening", phase: "transcribing" })).toEqual({
      do: "sent",
    });
    const asked = [...old, say("3", "user")];
    expect(nextStep(talk, { ...quiet, stage: "sent", isWorking: true, lines: asked })).toBeNull();
    // Une réponse pas encore partie laisse à l'agent le temps de commencer.
    expect(nextStep(talk, { ...quiet, stage: "sent", lines: asked })).toEqual({
      do: "listen",
      inMs: 8000,
    });
    const replied = [...asked, say("4", "assistant"), say("5", "assistant", true)];
    const busy = { ...quiet, stage: "sent", isWorking: true, lines: replied } as const;
    expect(nextStep(talk, busy)).toEqual({ do: "read", reply: replied[3] });
    talk.read.add("4");
    expect(nextStep(talk, { ...busy, stage: "reading" })).toBeNull();
    expect(nextStep(talk, { ...busy, stage: "idle" })).toBeNull();
    const done = [...asked, say("4", "assistant"), say("5", "assistant")];
    expect(nextStep(talk, { ...quiet, lines: done })).toEqual({ do: "read", reply: done[4] });
    talk.read.add("5");
    expect(nextStep(talk, { ...quiet, isAsking: true, lines: done })).toBeNull();
    expect(nextStep(talk, { ...quiet, lines: done })).toEqual({ do: "listen", inMs: 500 });
  });
  it("lit la première réponse d'une session vide, même arrivée d'un coup", () => {
    const talk = createConversation("t");
    expect(nextStep(talk, { ...quiet, lines: [] })?.do).toBe("listen");
    const lines = [say("1", "user"), say("2", "assistant")];
    expect(nextStep(talk, { ...quiet, stage: "sent", lines })).toEqual({
      do: "read",
      reply: lines[1],
    });
  });
  it("ne lit jamais l'ancien historique, même rechargé", () => {
    const talk = createConversation("t");
    nextStep(talk, { ...quiet, lines: old });
    const reloaded = [say("0", "assistant"), ...old];
    expect(nextStep(talk, { ...quiet, lines: reloaded })?.do).toBe("listen");
    expect(nextStep(talk, { ...quiet, lines: [say("0", "assistant")] })?.do).toBe("listen");
  });
  it("rend la main quand Louis arrête ou jette sa dictée, et après trois prises vides", () => {
    const talk = createConversation("t");
    const at = (stage: "listening" | "sent", phase: "transcribing" | "idle" | "error") =>
      nextStep(talk, { ...quiet, lines: old, stage, phase, errorCode: "no-speech" })?.do;
    expect(at("listening", "transcribing")).toBe("handOver");
    expect(at("listening", "idle")).toBe("end");
    expect([at("sent", "error"), at("sent", "error"), at("sent", "error")]).toEqual([
      "listen",
      "listen",
      "handOver",
    ]);
  });
});
