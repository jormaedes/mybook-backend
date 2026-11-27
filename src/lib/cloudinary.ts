import "dotenv/config";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";

cloudinary.config({
	cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
	api_key: process.env.CLOUDINARY_API_KEY,
	api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Envia um Buffer (vindo do Multer) para o Cloudinary
export function uploadBuffer(
	buffer: Buffer,
	folder: string
): Promise<UploadApiResponse> {
	return new Promise((resolve, reject) => {
		const stream = cloudinary.uploader.upload_stream(
			{ folder, resource_type: "image" },
			(err, result) => {
				if (err || !result) return reject(err ?? new Error("Upload falhou."));
				resolve(result);
			}
		);
		stream.end(buffer);
	});
}

export { cloudinary };