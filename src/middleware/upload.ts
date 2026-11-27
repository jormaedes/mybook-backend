import multer from "multer";

const ALLOWED = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export const upload = multer({
	storage: multer.memoryStorage(), // sem escrever no disco
	limits: {
		fileSize: 5 * 1024 * 1024, // 5 MB por imagem
		files: 4,
	},
	fileFilter: (_req, file, cb) => {
		if (ALLOWED.includes(file.mimetype)) return cb(null, true);
		cb(Object.assign(new Error("Só são permitidas imagens JPG, PNG, WebP ou GIF."), { status: 400 }));
	},
});