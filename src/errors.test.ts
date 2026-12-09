import { afterEach, expect, test } from "vitest";
import { translateError } from "./errors";
import i18n from "./i18n";

const coded = (code: string, params: object, message = "english text from Rust"): string =>
  JSON.stringify({ code, params, message });

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const tooOld = coded("interpreter_too_old", { path: "/usr/bin/python", version: "3.8", min: "3.9" });

test("a known code is a sentence in the UI language, with its parameters", async () => {
  await i18n.changeLanguage("en");
  const english = translateError(tooOld);
  expect(english).toContain("/usr/bin/python");
  expect(english).toContain("3.8");
  expect(english).toContain("3.9");
  expect(english).not.toContain("english text from Rust");

  await i18n.changeLanguage("it");
  const italian = translateError(tooOld);
  expect(italian).toContain("3.9");
  expect(italian).toContain("/usr/bin/python");
  expect(italian).not.toBe(english);
});

test("update_other_instances is the sentence of Q33 in both languages", async () => {
  const text = coded("update_other_instances", {});
  expect(translateError(text)).toBe("Close the other Stepscope windows first.");
  await i18n.changeLanguage("it");
  expect(translateError(text)).toBe("Chiudi prima le altre finestre di Stepscope.");
});

test("update_running names the update, not a package installation, in both languages", async () => {
  const text = coded("update_running", {});
  expect(translateError(text)).toBe("An update is being installed. Wait for it to finish.");
  await i18n.changeLanguage("it");
  expect(translateError(text)).toBe("Un aggiornamento è in corso. Attendi che finisca.");
});

test("a stalled update download is a timeout in both languages; another failure keeps its detail", async () => {
  const stalled = coded("update_failed", { detail: "the connection timed out", reason: "timeout" });
  const other = coded("update_failed", { detail: "bad signature" });
  expect(translateError(stalled)).toBe("The update failed: the connection timed out.");
  expect(translateError(other)).toBe("The update failed: bad signature");
  await i18n.changeLanguage("it");
  expect(translateError(stalled)).toBe("L'aggiornamento non è riuscito: la connessione è scaduta.");
  expect(translateError(other)).toBe("L'aggiornamento non è riuscito: bad signature");
});

test("an unknown code gives its message", () => {
  expect(translateError(coded("from_the_future", { x: 1 }))).toBe("english text from Rust");
});

test("a package spec error is translated by its reason; an unknown reason gives the message", () => {
  const known = translateError(coded("package_spec_invalid", { spec: "-r x", reason: "option" }));
  expect(known).toContain("-r x");
  expect(known).not.toContain("english text from Rust");
  expect(translateError(coded("package_spec_invalid", { spec: "x", reason: "new_reason" }))).toBe(
    "english text from Rust",
  );
});

test("a group key with a missing or non-string reason gives the message, not an object or a key", () => {
  expect(translateError('{"code":"package_spec_invalid","params":{},"message":"x"}')).toBe("x");
  expect(translateError(coded("package_spec_invalid", { reason: 7 }, "x"))).toBe("x");
  expect(translateError(coded("package_spec_invalid", { reason: { a: 1 } }, "x"))).toBe("x");
});

test("a plain string, an Error and other values give their text", () => {
  expect(translateError("cannot write /a: disk full")).toBe("cannot write /a: disk full");
  expect(translateError(new Error("boom"))).toBe("boom");
  expect(translateError({ code: 1 })).toBe("[object Object]");
  expect(translateError(undefined)).toBe("undefined");
});

test("text that looks like JSON but is not a coded error is returned as it is", () => {
  expect(translateError("{not json")).toBe("{not json");
  expect(translateError('{"code":7}')).toBe('{"code":7}');
  expect(translateError('["interpreter_not_found"]')).toBe('["interpreter_not_found"]');
});

test("an Error that carries the coded text is translated too", () => {
  expect(translateError(new Error(tooOld))).toBe(translateError(tooOld));
});

test("an env_failed error names its step in the UI language, for every step", async () => {
  for (const step of ["probe", "data", "copy", "venv", "ensurepip", "lock"]) {
    const error = coded("env_failed", { step, detail: "disk on fire" });
    await i18n.changeLanguage("en");
    const english = translateError(error);
    expect(english).toContain("disk on fire");
    expect(english).not.toContain("env_steps");
    expect(english).not.toContain(`(${step})`);
    await i18n.changeLanguage("it");
    const italian = translateError(error);
    expect(italian).toContain("disk on fire");
    expect(italian).not.toContain("env_steps");
    expect(italian).not.toContain(`(${step})`);
    expect(italian).not.toBe(english);
  }
});
