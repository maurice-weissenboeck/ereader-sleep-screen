// The files of the command ereader-sleep-screen, as bin.mjs hands them to main.mjs in its io: reading the picture,
// writing the PNG, and asking what is at a path. A module of its own, so that the tests can call these functions
// without starting the command, which bin.mjs does when it is loaded.

import { lstat, open, rename, stat, unlink } from 'node:fs/promises';

/** How many bytes one read of the picture asks for. */
const PIECE = 1024 * 1024;

/**
 * At most `most` bytes from the start of a file, read a piece at a time, so that a file far larger than that (or one
 * without an end, such as /dev/zero) is never read whole.
 * @param {string} file
 * @param {number} most
 * @returns {Promise<Uint8Array>}
 */
export async function readAtMost(file, most) {
  const handle = await open(file, 'r');
  try {
    /** @type {Uint8Array[]} */
    const pieces = [];
    let length = 0;
    while (length < most) {
      const piece = new Uint8Array(Math.min(PIECE, most - length));
      const { bytesRead } = await handle.read(piece, 0, piece.length, null);
      if (bytesRead === 0) break;
      pieces.push(piece.subarray(0, bytesRead));
      length += bytesRead;
    }
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const piece of pieces) {
      bytes.set(piece, at);
      at += piece.length;
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

/**
 * Writes the bytes through an open file, with `sync` makes the system put them on the disk (fsync), and closes it; a
 * sync or a close that fails fails the write. Rejects with the first error.
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {Uint8Array} bytes
 * @param { { sync: boolean } } options
 */
async function writeAndClose(handle, bytes, { sync }) {
  try {
    await handle.writeFile(bytes);
    if (sync) await handle.sync();
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
  await handle.close();
}

/**
 * Writes a new file. It is created with the flag wx, which fails with EEXIST when anything is at the path, and
 * removed again when the write fails after that, so a failed write leaves nothing. Only a process killed during the
 * write, or a crash of the machine, can leave part of the file. It is not synced: there is no old file to keep, and
 * the command promises nothing about a new file across a crash of the machine.
 * @param {string} file
 * @param {Uint8Array} bytes
 */
export async function create(file, bytes) {
  const handle = await open(file, 'wx');
  try {
    await writeAndClose(handle, bytes, { sync: false });
  } catch (error) {
    await unlink(file).catch(() => {});
    throw error;
  }
}

/**
 * The name of the file the bytes go to before they replace a file: beside it, with the id of the process, so that
 * two runs that replace the same file at the same time never write to the same part file.
 * @param {string} file
 * @param {number} pid
 */
export const partName = (file, pid) => `${file}.${pid}.part`;

/**
 * Replaces a file, or makes it when nothing is there: the bytes go to a new file beside it (partName with the id of
 * this process), which is then renamed over the file, so the file holds either what it held before or all of the new
 * bytes. The part file is synced before the rename: otherwise, after a crash of the machine, some file systems can
 * show the rename without the bytes, so an empty or partly written file at the name. The rename itself is not synced:
 * when a crash loses it, the file holds what it held before, which keeps the promise.
 *
 * A symbolic link at the file is replaced by the file, not followed. The part file is created with the flag wx: when
 * anything is at its name (a file, a folder, a symbolic link), the replace fails with EEXIST, the error's path naming
 * it, and leaves it as it is; when that name is too long for the folder, it fails with ENAMETOOLONG, the error's path
 * naming it too. When the write, the sync or the rename fails, the part file, which this call created, is removed,
 * and nothing else. A process killed after it created its part file and before the rename leaves that file behind,
 * and no later run removes it.
 * @param {string} file
 * @param {Uint8Array} bytes
 */
export async function replace(file, bytes) {
  const part = partName(file, process.pid);
  const handle = await open(part, 'wx');
  try {
    await writeAndClose(handle, bytes, { sync: true });
    await rename(part, file);
  } catch (error) {
    await unlink(part).catch(() => {});
    throw error;
  }
}

/**
 * What is at a path as the person sees it: a folder, also a symbolic link to one (followed only to tell that); anything
 * else ('file'), also a symbolic link to a file or one whose target is gone, which replace swaps for the PNG's file;
 * or nothing. Any error of the first look is 'none': the check of the folder or the write then says why.
 * @param {string} file
 * @returns {Promise<'none' | 'file' | 'folder'>}
 */
export async function entry(file) {
  let found;
  try {
    found = await lstat(file);
  } catch {
    return 'none';
  }
  if (found.isDirectory()) return 'folder';
  // a link whose target cannot be read stays 'file', as a link whose target is gone
  if (found.isSymbolicLink() && (await isFolder(file))) return 'folder';
  return 'file';
}

/**
 * Whether a path names a folder, a symbolic link followed to what it points to (on macOS, /tmp is such a link). Any
 * error is false.
 * @param {string} file
 */
export async function isFolder(file) {
  try {
    return (await stat(file)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether two paths name the same file, symbolic links followed: both exist, on the same device, with the same inode.
 * Any error is false.
 * @param {string} a
 * @param {string} b
 */
export async function sameFile(a, b) {
  try {
    const [first, second] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]);
    return first.dev === second.dev && first.ino === second.ino;
  } catch {
    return false;
  }
}
