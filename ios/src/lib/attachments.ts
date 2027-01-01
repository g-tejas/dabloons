/**
 * Attachments for the AI chat: a photo from the camera, photos from the
 * library, or files from the Files app. Photos are shrunk to at most 2048 px
 * and sent as JPEG (plenty for a receipt, and small to upload); files go as
 * they are. Everything is read as base64 for POST /v1/chat/messages, where the
 * server saves it for the agent (server/src/attachments.ts).
 */
import { CameraView } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type { ShareIntentFile } from 'expo-share-intent';
import { Image, Platform } from 'react-native';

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
  if (!permission.granted) throw new AttachmentError('Allow camera access for Penny in Settings to take a photo.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return [];
  return Promise.all(result.assets.map((asset) => fromPhoto(asset)));
}

export const canScan = Platform.OS === 'ios' && CameraView.isDocumentScannerAvailable;

/** Keep the pages in order as images: the model sees them directly, unlike an image-only PDF. */
export async function scanDocument(limit: number): Promise<DraftAttachment[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new AttachmentError('Allow camera access for Penny in Settings to scan documents.');
  const scan = await CameraView.scanDocumentAsync({ quality: 0.9 });
  if (!scan) return [];
  try {
    if (scan.pages.length > limit) {
      throw new AttachmentError(`This scan has ${scan.pages.length} pages. Scan up to ${limit} at a time or attach a PDF from Files.`);
    }
    // Don't decode a whole statement's worth of full-resolution images at once.
    const pages: DraftAttachment[] = [];
    for (const [index, uri] of scan.pages.entries()) {
      const { width, height } = await Image.getSize(uri);
      pages.push(await fromPhoto({ uri, width, height, fileName: `Scan page ${index + 1}` }));
    }
    return pages;
  } finally {
    // Only the resized copies belong to the draft.
    for (const uri of scan.pages) {
      try { new File(uri).delete(); } catch { /* The system can purge its cache. */ }
    }
  }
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

/**
 * Files shared to dabloons from another app (the share sheet's extension
 * hands them over in the app group): photos are shrunk like picked ones,
 * anything else goes as it is.
 */
export async function fromShared(files: ShareIntentFile[]): Promise<DraftAttachment[]> {
  return Promise.all(
    files.slice(0, MAX_ATTACHMENTS).map(async (shared) => {
      const mimeType = shared.mimeType || 'application/octet-stream';
      const uri = shared.path.startsWith('file://') ? shared.path : `file://${shared.path}`;
      if (/^image\//.test(mimeType)) {
        let { width, height } = shared;
        if (!width || !height) ({ width, height } = await ImageManipulator.manipulate(uri).renderAsync());
        return fromPhoto({ uri, width, height, fileName: shared.fileName });
      }
      const file = new File(uri);
      const size = shared.size ?? file.size;
      if (size > MAX_ATTACHMENT_BYTES) throw new AttachmentError(`${shared.fileName} is larger than 20 MB.`);
      return {
        key: key(),
        name: shared.fileName,
        mimeType,
        size,
        uri,
        data: await file.base64(),
        image: false,
      };
    }),
  );
}

type PhotoSource = Pick<ImagePicker.ImagePickerAsset, 'uri' | 'width' | 'height'> & { fileName?: string | null };

async function fromPhoto(asset: PhotoSource): Promise<DraftAttachment> {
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
