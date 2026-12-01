import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import { validationResult, body } from "express-validator";
import type { Prisma } from "../../generated/prisma/client.js";
import type { UploadApiResponse } from "cloudinary";
import { prisma } from "../lib/prisma.js";
import { cloudinary, uploadBuffer } from "../lib/cloudinary.js";
import { ensureAuth } from "../middleware/ensureAuth.js";
import { preventGuestMutation } from "../middleware/preventGuestMutation.js";
import { upload } from "../middleware/upload.js";

const usersRouter = Router();

const profileValidators = [
	body("username").optional().trim().notEmpty().withMessage("Username não pode ser vazio."),
	body("email").optional().trim().isEmail().withMessage("Email inválido."),
	body("password").optional().trim().notEmpty().withMessage("A palavra-passe não pode ser vazia."),
];

// GET /api/users/search?username=...
usersRouter.get("/search", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	const username = req.query.username;
	if (typeof username !== "string" || !username.trim()) {
		return res.status(400).json({ error: "Informe um username para pesquisar." });
	}

	try {
		const users = await prisma.user.findMany({
			where: {
				username: { contains: username.trim(), mode: "insensitive" },
			},
			select: {
				id: true,
				username: true,
				avatarUrl: true,
				bio: true,
			},
			orderBy: { username: "asc" },
			take: 20,
		});

		return res.json({ users });
	} catch (error) {
		next(error);
	}
});

// GET /api/users/:id
usersRouter.get("/:id", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	const userId = Number(req.params.id);
	if (!Number.isInteger(userId) || userId <= 0) {
		return res.status(400).json({ error: "ID de utilizador inválido." });
	}

	try {
		const user = await prisma.user.findUnique({
			where: { id: userId },
			select: {
				id: true,
				username: true,
				avatarUrl: true,
				coverUrl: true,
				bio: true,
				createdAt: true,
				_count: {
					select: { posts: true, followers: true, following: true },
				},
			},
		});

		if (!user) return res.status(404).json({ error: "Utilizador não encontrado." });
		return res.json({ user });
	} catch (error) {
		next(error);
	}
});

// PATCH /api/users/me
usersRouter.patch(
	"/me",
	ensureAuth,
	upload.fields([
		{ name: "avatar", maxCount: 1 },
		{ name: "cover", maxCount: 1 },
	]),
	preventGuestMutation,
	profileValidators,
	async (req: Request, res: Response, next: NextFunction) => {
		const errors = validationResult(req);
		if (!errors.isEmpty()) {
			return res.status(400).json({ errors: errors.array() });
		}

		if (req.body.avatarUrl !== undefined || req.body.coverUrl !== undefined) {
			return res.status(400).json({ error: "Envie avatar e cover como ficheiros." });
		}

		const files = (req.files as { [fieldname: string]: Express.Multer.File[] } | undefined) ?? {};
		const avatarFile = files.avatar?.[0];
		const coverFile = files.cover?.[0];
		const data: Prisma.UserUpdateInput = {};
		const uploaded: UploadApiResponse[] = [];

		if (req.body.username !== undefined) {
			if (typeof req.body.username !== "string") {
				return res.status(400).json({ error: "Username inválido." });
			}
			const username = req.body.username.trim();
			if (username.toLowerCase() === "guest") {
				return res.status(400).json({ error: "O nome 'guest' é reservado." });
			}
			data.username = username;
		}

		if (req.body.email !== undefined) {
			if (typeof req.body.email !== "string") {
				return res.status(400).json({ error: "Email inválido." });
			}
			data.email = req.body.email.trim();
		}

		if (req.body.password !== undefined) {
			if (typeof req.body.password !== "string" || !req.body.password.trim()) {
				return res.status(400).json({ error: "A palavra-passe não pode ser vazia." });
			}
			const saltRounds = Number(process.env.PASSWORD_HASH_NUMBER) || 10;
			data.password = await bcrypt.hash(req.body.password, saltRounds);
		}

		if (Object.keys(data).length === 0 && !avatarFile && !coverFile) {
			return res.status(400).json({ error: "Nenhuma alteração foi enviada." });
		}

		try {
			const existing = await prisma.user.findUnique({
				where: { id: req.user!.id },
				select: { avatarPublicId: true, coverPublicId: true },
			});
			if (!existing) return res.status(404).json({ error: "Utilizador não encontrado." });

			const uploadResults = await Promise.allSettled([
				...(avatarFile ? [uploadBuffer(avatarFile.buffer, "mybook/avatars")] : []),
				...(coverFile ? [uploadBuffer(coverFile.buffer, "mybook/covers")] : []),
			]);
			for (const result of uploadResults) {
				if (result.status === "fulfilled") uploaded.push(result.value);
			}
			if (uploaded.length !== uploadResults.length) {
				throw new Error("Falha ao enviar uma imagem.");
			}

			let uploadIndex = 0;
			if (avatarFile) {
				const image = uploaded[uploadIndex++];
				data.avatarUrl = image.secure_url;
				data.avatarPublicId = image.public_id;
			}
			if (coverFile) {
				const image = uploaded[uploadIndex];
				data.coverUrl = image.secure_url;
				data.coverPublicId = image.public_id;
			}

			const user = await prisma.user.update({
				where: { id: req.user!.id },
				data,
				omit: { password: true },
			});

			const oldImages = [
				avatarFile ? existing.avatarPublicId : null,
				coverFile ? existing.coverPublicId : null,
			].filter((publicId): publicId is string => Boolean(publicId));
			await Promise.allSettled(oldImages.map((publicId) => cloudinary.uploader.destroy(publicId)));

			return res.json({ user });
		} catch (error) {
			await Promise.allSettled(uploaded.map((image) => cloudinary.uploader.destroy(image.public_id)));
			if ((error as { code?: string }).code === "P2002") {
				return res.status(409).json({ error: "Username ou email já estão em uso." });
			}
			next(error);
		}
	}
);

export default usersRouter;