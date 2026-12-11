/** Validate with the same Chromium decoder used to display PNG/JPEG/GIF/WebP.
 * nativeImage.createFromBuffer only decodes PNG/JPEG and would reject valid
 * animated avatars. Image bytes stay inside the application's own renderer.
 */
export async function validateAvatarImage(
  bytes: Buffer,
  execute: (script: string) => Promise<unknown>,
): Promise<boolean> {
  const dataUrl = `data:application/octet-stream;base64,${bytes.toString('base64')}`;
  try {
    return await execute(`(async () => {
      const image = new Image();
      let timer;
      try {
        image.src = ${JSON.stringify(dataUrl)};
        await Promise.race([
          image.decode(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Image decode timeout')), 3000); }),
        ]);
        return image.naturalWidth > 0 && image.naturalHeight > 0;
      } catch { return false; }
      finally { clearTimeout(timer); }
    })()`) === true;
  } catch {
    return false;
  }
}
