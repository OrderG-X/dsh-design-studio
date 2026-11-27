// Shared by the sidebar and injected preview. FileSystemDirectoryReader returns batches.
export async function readDropFolder(folder) {
  const files = []
  let bytes = 0
  async function visit(dir, prefix) {
    const reader = dir.createReader()
    for (;;) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
      if (!batch.length) break
      for (const entry of batch) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const path = prefix + entry.name
        if (entry.isDirectory) await visit(entry, path + '/')
        else {
          const file = await new Promise((resolve, reject) => entry.file(resolve, reject))
          bytes += file.size
          if (files.length >= 1024 || bytes > 32 * 1024 * 1024) throw new Error('1024 files / 32 MB')
          files.push({ path, file })
        }
      }
    }
  }
  await visit(folder, '')
  return files
}
