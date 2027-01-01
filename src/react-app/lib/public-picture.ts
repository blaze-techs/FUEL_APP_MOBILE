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
  if (ctx) {
    // A see-through picture would turn black as a JPEG.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  }
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) =>
    canvas.toBlob(done, "image/jpeg", 0.82),
  );
  if (!blob) throw new Error("The picture could not be prepared.");
  return new File([blob], "picture.jpg", { type: "image/jpeg" });
}

/** Anybody with the address can see the picture: it is for the public page. */
export async function uploadPublicPicture(
  file: File,
  ownerId: string,
): Promise<string> {
  return (await uploadStationLogo(await smallPicture(file), ownerId)).url;
}
