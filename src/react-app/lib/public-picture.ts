/** Makes a picture small enough for a web page and puts it where visitors can see it. */
import { uploadStationLogo } from "@/react-app/lib/logo-storage-service";

export async function smallPicture(file: File, longest = 1400): Promise<File> {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  }).catch(() => {
    throw new Error("This file is not a picture that can be shown.");
  });
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // A logo cut out of its background must stay cut out.
  let clear = false;
  if (ctx && !/jpe?g/i.test(file.type)) {
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length && !clear; i += 4 * 5)
      clear = data[i] < 250;
  }
  const type = clear ? "image/png" : "image/jpeg";
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, type, 0.82),
  );
  if (!blob) throw new Error("The picture could not be prepared.");
  return new File([blob], clear ? "picture.png" : "picture.jpg", { type });
}

/** Anybody with the address can see the picture: it is for the public page. */
export async function uploadPublicPicture(
  file: File,
  ownerId: string,
): Promise<string> {
  return (await uploadStationLogo(await smallPicture(file), ownerId)).url;
}
