import type { CliRenderer } from "@opentui/core";
import { toast } from "@tuiparts/toast/solid";
import { type } from "arktype";

const stringValue = type("string");
const MAX_ERROR_LENGTH = 160;

export function errorMessage(
  cause: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  const value = cause instanceof Error ? cause.message : cause;
  if (!stringValue.allows(value)) return fallback;
  const message = Bun.stripANSI(value).trim();
  // Never put terminal controls, stack traces, or command dumps in a toast.
  if (
    !message ||
    message.length > MAX_ERROR_LENGTH ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(message)
  )
    return fallback;
  return message;
}

export function notifyError(cause: unknown, fallback?: string): void {
  const message = errorMessage(cause, fallback);
  toast.error(message, { id: `error:${message}` });
}

export function installErrorHandlers(renderer: CliRenderer): void {
  const onRejection = (cause: unknown) => notifyError(cause);
  const onException = (cause: Error) => {
    // An uncaught exception can leave application state inconsistent. Restore
    // the terminal before reporting the failure, rather than trying to resume.
    renderer.destroy();
    process.exitCode = 1;
    process.stderr.write(
      `${errorMessage(cause, "Sesh encountered an unexpected error and had to close.")}\n`,
    );
  };
  process.on("unhandledRejection", onRejection);
  process.on("uncaughtException", onException);
  renderer.once("destroy", () => {
    process.off("unhandledRejection", onRejection);
    process.off("uncaughtException", onException);
  });
}
