declare module "piexifjs" {
  type Ifd = Record<number, unknown>;
  export interface ExifObj {
    "0th"?: Ifd;
    Exif?: Ifd;
    GPS?: Ifd;
    Interop?: Ifd;
    "1st"?: Ifd;
    thumbnail?: string | null;
  }
  const piexif: {
    load(data: string): ExifObj;
    dump(obj: ExifObj): string;
    insert(exif: string, jpeg: string): string;
    remove(jpeg: string): string;
    ImageIFD: Record<string, number>;
    ExifIFD: Record<string, number>;
    GPSIFD: Record<string, number>;
  };
  export default piexif;
}
