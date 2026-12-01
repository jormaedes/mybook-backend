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

		const follows = await prisma.follow.findMany({
			where: {
				OR: [
					{ followerId: req.user!.id },
					{ followingId: req.user!.id }
				]
			},
			select: { followerId: true, followingId: true, status: true }
		});

		const usersWithFollowState = users.map((foundUser) => {
			const relation = follows.find((follow) =>
				(follow.followerId === req.user!.id && follow.followingId === foundUser.id) ||
				(follow.followerId === foundUser.id && follow.followingId === req.user!.id)
			);

			let followStatus: "PENDING" | "ACCEPTED" | "REQUEST_RECEIVED" | null = null;
			if (relation?.status === "ACCEPTED") followStatus = "ACCEPTED";
			else if (relation?.followerId === req.user!.id) followStatus = "PENDING";
			else if (relation?.followingId === req.user!.id) followStatus = "REQUEST_RECEIVED";

			return { ...foundUser, followStatus };
		});

		return res.json({ users: usersWithFollowState });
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

		const [acceptedFollowers, acceptedFollowing, relation] = await Promise.all([
			prisma.follow.count({ where: { followingId: userId, status: "ACCEPTED" } }),
			prisma.follow.count({ where: { followerId: userId, status: "ACCEPTED" } }),
			prisma.follow.findUnique({
				where: { followerId_followingId: { followerId: req.user!.id, followingId: userId } }
			}),
		]);

		const incomingRelation = relation ?? await prisma.follow.findUnique({
			where: { followerId_followingId: { followerId: userId, followingId: req.user!.id } }
		});

		let followStatus: "PENDING" | "ACCEPTED" | "REQUEST_RECEIVED" | null = null;
		if (incomingRelation?.status === "ACCEPTED") followStatus = "ACCEPTED";
		else if (incomingRelation?.followerId === req.user!.id) followStatus = "PENDING";
		else if (incomingRelation?.followingId === req.user!.id) followStatus = "REQUEST_RECEIVED";

		return res.json({
			user: {
				...user,
				_count: {
					posts: user._count.posts,
					followers: acceptedFollowers,
					following: acceptedFollowing
				},
				followStatus
			}
		});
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

function parseUserId(value: string | string[], res: Response): number | null {
	if (Array.isArray(value)) {
		res.status(400).json({ error: "ID de utilizador inválido." });
		return null;
	}
	const id = Number(value);
	if (!Number.isInteger(id) || id <= 0) {
		res.status(400).json({ error: "ID de utilizador inválido." });
		return null;
	}
	return id;
}

// POST /api/users/:id/follow
usersRouter.post("/:id/follow", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const targetId = parseUserId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (targetId === null) return;
		if (targetId === user.id) {
			return res.status(400).json({ error: "Não podes seguir-te a ti próprio." });
		}

		const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
		if (!target) return res.status(404).json({ error: "Utilizador não encontrado." });

		const follow = await prisma.follow.upsert({
			where: { followerId_followingId: { followerId: user.id, followingId: targetId } },
			create: { followerId: user.id, followingId: targetId, status: "PENDING" },
			update: {}
		});

		return res.status(follow.status === "ACCEPTED" ? 200 : 201).json({
			follow: { status: follow.status, followingId: targetId }
		});
	} catch (error) {
		next(error);
	}
});

// PATCH /api/users/:id/follow
usersRouter.patch("/:id/follow", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const followerId = parseUserId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (followerId === null) return;

		const follow = await prisma.follow.findUnique({
			where: { followerId_followingId: { followerId, followingId: user.id } }
		});
		if (!follow) return res.status(404).json({ error: "Pedido de seguimento não encontrado." });
		if (follow.status === "ACCEPTED") {
			return res.json({ follow: { status: "ACCEPTED", followerId } });
		}

		const accepted = await prisma.follow.update({
			where: { followerId_followingId: { followerId, followingId: user.id } },
			data: { status: "ACCEPTED" }
		});
		return res.json({ follow: { status: accepted.status, followerId } });
	} catch (error) {
		next(error);
	}
});

// DELETE /api/users/:id/follow
// Cancela um pedido/segue ou recusa um pedido recebido.
usersRouter.delete("/:id/follow", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const targetId = parseUserId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (targetId === null) return;

		const outgoing = await prisma.follow.deleteMany({
			where: { followerId: user.id, followingId: targetId }
		});
		if (outgoing.count > 0) return res.status(204).end();

		const incoming = await prisma.follow.deleteMany({
			where: { followerId: targetId, followingId: user.id }
		});
		if (incoming.count > 0) return res.status(204).end();

		return res.status(404).json({ error: "Pedido ou relação de seguimento não encontrado." });
	} catch (error) {
		next(error);
	}
});

// GET /api/users/me/follows/requests
usersRouter.get("/me/follows/requests", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		if (!user) return res.status(401).json({ error: "Não autorizado" });

		const requests = await prisma.follow.findMany({
			where: { followingId: user.id, status: "PENDING" },
			include: {
				follower: { select: { id: true, username: true, avatarUrl: true, bio: true } }
			},
			orderBy: { createdAt: "desc" }
		});

		return res.json({ requests });
	} catch (error) {
		next(error);
	}
});

export default usersRouter;