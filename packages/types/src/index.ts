import type {
  CommandResults,
  CoreCommands,
  DesktopCommands,
  IndexReadCommands,
  IndexWriteCommands,
  ShellCommands,
  WindowEventName,
} from './wire.gen.ts'

export * from './wire.gen.ts'

type Command =
  | CoreCommands
  | DesktopCommands
  | IndexReadCommands
  | IndexWriteCommands
  | ShellCommands

/**
 * Every command with its arguments and result.
 */
export type Commands = {
  [C in Command as C['command']]: {
    args: keyof C extends 'command' ? Record<string, never> : Omit<C, 'command'>
    result: Extract<CommandResults, { command: C['command'] }>['result']
  }
}

/**
 * Maps each `WindowEventName` to its payload type.
 */
export type WindowEvents = Record<WindowEventName, string>
