import { describe, expect, it, vi } from 'vitest';
import { pickFolder } from './folderPicker';

function dialog(returnValue: string | string[] | null) {
  return vi.fn(async () => returnValue);
}

describe('pickFolder', () => {
  it('returns the selected folder', async () => {
    const openDialog = dialog('C:\\Work\\App');
    await expect(
      pickFolder({ openDialog, title: 'Add a project folder', inDesktopApp: true }),
    ).resolves.toEqual({ status: 'selected', path: 'C:\\Work\\App' });
    expect(openDialog).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: 'Add a project folder',
    });
  });

  it('treats null and an empty selection as a cancel', async () => {
    await expect(
      pickFolder({ openDialog: dialog(null), title: 'Pick', inDesktopApp: true }),
    ).resolves.toEqual({ status: 'cancelled' });
    await expect(
      pickFolder({ openDialog: dialog(''), title: 'Pick', inDesktopApp: true }),
    ).resolves.toEqual({ status: 'cancelled' });
  });

  it('surfaces a rejected picker call instead of swallowing it', async () => {
    const openDialog = vi.fn(async () => {
      throw new Error('dialog.open not allowed');
    });
    const result = await pickFolder({
      openDialog,
      title: 'Pick',
      inDesktopApp: true,
    });
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.message).toContain('dialog.open not allowed');
    }
  });

  it('surfaces a non-Error rejection too', async () => {
    const openDialog = vi.fn(async () => {
      throw 'ipc unavailable';
    });
    const result = await pickFolder({
      openDialog,
      title: 'Pick',
      inDesktopApp: true,
    });
    expect(result).toEqual({
      status: 'failed',
      message:
        'The folder picker could not open (ipc unavailable). Check the app permissions and try again.',
    });
  });

  it('reports that the picker needs the desktop app in browser preview', async () => {
    const openDialog = vi.fn();
    const result = await pickFolder({
      openDialog,
      title: 'Pick',
      inDesktopApp: false,
    });
    expect(result.status).toBe('failed');
    expect(openDialog).not.toHaveBeenCalled();
  });
});
