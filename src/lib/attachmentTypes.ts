export type AttachmentView = {
  id: number;
  url: string;
  mime: string;
  size: number;
};

export const MAX_ATTACHMENTS = 9;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
