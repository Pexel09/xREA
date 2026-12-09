/**
 * Native folder picker wrapper.
 *
 * Tauri's dialog plugin rejects when the call cannot run (dialog plugin not
 * registered, capability missing, IPC failure) and resolves `null` when the
 * user simply cancels. Collapsing both into one silent `null` makes a broken
 * picker look like a cancel, so the two outcomes are kept distinct here and
 * the caller can show the failure instead of doing nothing.
 */

export interface FolderDialogOptions {
  directory: boolean;
  multiple: boolean;
  title: string;
}

export type OpenFolderDialogFn = (
  options: FolderDialogOptions,
) => Promise<string | string[] | null>;

export type FolderPickResult =
  | { status: 'selected'; path: string }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

export interface PickFolderOptions {
  openDialog: OpenFolderDialogFn;
  title: string;
  /** False in a plain browser preview, where no native dialog exists. */
  inDesktopApp: boolean;
}

function errorDetail(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error.trim();
  }
  return 'unknown error';
}

/**
 * Opens the native folder picker and reports exactly one of: a chosen
 * folder, a user cancel, or a visible failure with the underlying detail.
 */
export async function pickFolder({
  openDialog,
  title,
  inDesktopApp,
}: PickFolderOptions): Promise<FolderPickResult> {
  if (!inDesktopApp) {
    return {
      status: 'failed',
      message: 'The folder picker is only available in the xREA desktop app.',
    };
  }

  let selected: string | string[] | null;
  try {
    selected = await openDialog({ directory: true, multiple: false, title });
  } catch (error) {
    return {
      status: 'failed',
      message: `The folder picker could not open (${errorDetail(error)}). Check the app permissions and try again.`,
    };
  }

  if (typeof selected === 'string' && selected.length > 0) {
    return { status: 'selected', path: selected };
  }

  return { status: 'cancelled' };
}
