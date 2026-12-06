/**
 * Attachments for the AI chat: a photo from the camera, photos from the
 * library, or files from the Files app. Photos are shrunk to at most 2048 px
 * and sent as JPEG (plenty for a receipt, and small to upload); files go as
 * they are. Everything is read as base64 for POST /v1/chat/messages, where the
 * server saves it for the agent (server/src/attachments.ts).
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

export type DraftAttachment = {
  key: string;
  name: string;
  mimeType: string;
  size: number;
  /** A local file to preview it with. */
  uri: string;
  /** The file, base64. */
  data: string;
  image: boolean;
};

/** Per file, as the server takes it. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;
const MAX_SIDE = 2048;

export class AttachmentError extends Error {}

let counter = 0;
const key = () => `a${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Take a photo with the camera; nothing when cancelled. */
export async function takePhoto(): Promise<DraftAttachment[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new AttachmentError('Allow camera access for dabloons in Settings to take a photo.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return [];
  return Promise.all(result.assets.map((asset) => fromPhoto(asset)));
}

/** Pick photos from the library (no permission needed: the system picker only hands over what is chosen). */
export async function choosePhotos(limit: number): Promise<DraftAttachment[]> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, limit),
    quality: 1,
  });
  if (result.canceled) return [];
  return Promise.all(result.assets.map((asset) => fromPhoto(asset)));
}

/** Pick files from the Files app. */
export async function chooseFiles(): Promise<DraftAttachment[]> {
  const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (result.canceled) return [];
  return Promise.all(
    result.assets.map(async (asset) => {
      const file = new File(asset.uri);
      const size = asset.size ?? file.size;
      if (size > MAX_ATTACHMENT_BYTES) throw new AttachmentError(`${asset.name} is larger than 20 MB.`);
      const mimeType = asset.mimeType || 'application/octet-stream';
      return {
        key: key(),
        name: asset.name,
        mimeType,
        size,
        uri: asset.uri,
        data: await file.base64(),
        image: /^image\/(jpeg|png|gif|webp|heic)$/.test(mimeType),
      };
    }),
  );
}

async function fromPhoto(asset: ImagePicker.ImagePickerAsset): Promise<DraftAttachment> {
  const context = ImageManipulator.manipulate(asset.uri);
  const longest = Math.max(asset.width, asset.height);
  if (longest > MAX_SIDE) {
    context.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ base64: true, compress: 0.8, format: SaveFormat.JPEG });
  if (!saved.base64) throw new AttachmentError('Could not read the photo.');
  const stem = (asset.fileName ?? 'photo').replace(/\.[^.]+$/, '');
  return {
    key: key(),
    name: `${stem}.jpg`,
    mimeType: 'image/jpeg',
    size: Math.floor((saved.base64.length * 3) / 4),
    uri: saved.uri,
    data: saved.base64,
    image: true,
  };
}

/** "1.2 MB", "340 KB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
