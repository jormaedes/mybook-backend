import { Router } from "express";
import type { Request, Response, NextFunction } from "express";
import { prisma } from "../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { ensureAuth } from "../middleware/ensureAuth.js";
import { upload } from "../middleware/upload.js";
import { cloudinary, uploadBuffer } from "../lib/cloudinary.js";
import type { UploadApiResponse } from "cloudinary";

const postsRouter = Router();

const postInclude = {
	author: {
		select: { id: true, username: true, avatarUrl: true }
	},
	images: { orderBy: { position: "asc" as const } },
	comments: {
		orderBy: { createdAt: "asc" as const },
		include: {
			author: { select: { id: true, username: true, avatarUrl: true } }
		}
	},
	likes: {
		select: { userId: true }
	},
	_count: {
		select: { comments: true, likes: true }
	}
};

function parseId(value: string | string[], res: Response): number | null {
	if (Array.isArray(value)) {
		res.status(400).json({ error: "ID inválido." });
		return null;
	}
	const id = Number(value);
	if (!Number.isInteger(id) || id <= 0) {
		res.status(400).json({ error: "ID inválido." });
		return null;
	}
	return id;
}

// GET /api/posts/feed
postsRouter.get("/feed", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		if (!user) return res.status(401).json({ error: "Não autorizado" });

		const posts = await prisma.post.findMany({
			where: {
				OR: [
					{ authorId: user.id },
					{
						author: {
							followers: {
								some: { followerId: user.id, status: "ACCEPTED" }
							}
						}
					}
				]
			},
			include: postInclude,
			orderBy: { createdAt: "desc" }
		});

		res.json({ posts });
	} catch (error) {
		next(error);
	}
});

// GET /api/posts/user/:userId
postsRouter.get("/user/:userId", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const userId = parseId(req.params.userId, res);
		if (userId === null) return;

		const posts = await prisma.post.findMany({
			where: { authorId: userId },
			include: postInclude,
			orderBy: { createdAt: "desc" }
		});

		res.json({ posts });
	} catch (error) {
		next(error);
	}
});

// POST /api/posts
postsRouter.post("/", ensureAuth, upload.array("images", 4), async (req: Request, res: Response, next: NextFunction) => {
	const files = (req.files as Express.Multer.File[] | undefined) ?? [];
	const content = typeof req.body.content === "string" ? req.body.content.trim() : "";

	if (!content && files.length === 0) {
		return res.status(400).json({ error: "O post precisa de texto ou de pelo menos uma imagem." });
	}
	if (content.length > 2000) {
		return res.status(400).json({ error: "O texto pode ter no máximo 2000 caracteres." });
	}

	let uploaded: UploadApiResponse[] = [];

	try {
		// 1. Enviar todas as imagens em paralelo
		const results = await Promise.allSettled(
			files.map((f) => uploadBuffer(f.buffer, "odinbook/posts"))
		);
		uploaded = results
			.filter((r): r is PromiseFulfilledResult<UploadApiResponse> => r.status === "fulfilled")
			.map((r) => r.value);

		// Se alguma falhou, não fiques com imagens órfãs: apaga as que subiram
		if (uploaded.length !== files.length) {
			throw new Error("Falha ao enviar uma ou mais imagens.");
		}

		// 2. Guardar post + imagens numa só operação
		const post = await prisma.post.create({
			data: {
				content: content || null,
				authorId: req.user!.id,
				images: {
					create: uploaded.map((u, i) => ({
						url: u.secure_url,
						publicId: u.public_id,
						position: i,
					})),
				},
			},
			include: postInclude,
		});

		res.status(201).json({ post });
	} catch (err) {
		// Limpeza: se o post não foi criado, apaga o que foi para o Cloudinary
		await Promise.allSettled(uploaded.map((u) => cloudinary.uploader.destroy(u.public_id)));
		next(err);
	}
});

// GET /api/posts/:id
postsRouter.get("/:id", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const id = parseId(req.params.id, res);
		if (id === null) return;

		const post = await prisma.post.findUnique({
			where: { id },
			include: postInclude
		});
		if (!post) return res.status(404).json({ error: "Post não encontrado." });

		res.json({ post });
	} catch (error) {
		next(error);
	}
});

// PATCH /api/posts/:id
postsRouter.patch("/:id", ensureAuth, upload.array("images", 4), async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const id = parseId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (id === null) return;

		const existing = await prisma.post.findUnique({
			where: { id },
			select: { authorId: true, content: true, images: { select: { url: true, publicId: true } } }
		});
		if (!existing) return res.status(404).json({ error: "Post não encontrado." });
		if (existing.authorId !== user.id) {
			return res.status(403).json({ error: "Não tens permissão para editar este post." });
		}

		const files = (req.files as Express.Multer.File[] | undefined) ?? [];
		const data: Prisma.PostUpdateInput = {};
		let replacementRequested = false;

		if (req.body?.content !== undefined) {
			if (typeof req.body.content !== "string") {
				return res.status(400).json({ error: "content deve ser texto." });
			}
			const content = req.body.content.trim();
			if (content.length > 2000) {
				return res.status(400).json({ error: "O texto pode ter no máximo 2000 caracteres." });
			}
			data.content = content || null;
		}

		if (req.body?.images !== undefined) {
			replacementRequested = req.body.images === "[]" || (Array.isArray(req.body.images) && req.body.images.length === 0);
			if (!replacementRequested) {
				return res.status(400).json({ error: "Para alterar imagens, envie novos ficheiros em multipart/form-data." });
			}
		}

		if (files.length > 0) replacementRequested = true;

		const nextContent = req.body?.content !== undefined
			? (typeof req.body.content === "string" ? req.body.content.trim() : null)
			: existing.content;
		const nextHasImages = replacementRequested
			? files.length > 0
			: existing.images.length > 0;

		if (!nextContent && !nextHasImages) {
			return res.status(400).json({ error: "O post precisa de texto ou pelo menos uma imagem." });
		}
		if (Object.keys(data).length === 0 && !replacementRequested) {
			return res.status(400).json({ error: "Nenhuma alteração foi enviada." });
		}

		let uploaded: UploadApiResponse[] = [];
		try {
			if (files.length > 0) {
				const results = await Promise.allSettled(
					files.map((file) => uploadBuffer(file.buffer, "odinbook/posts"))
				);
				uploaded = results
					.filter((result): result is PromiseFulfilledResult<UploadApiResponse> => result.status === "fulfilled")
					.map((result) => result.value);

				if (uploaded.length !== files.length) {
					throw new Error("Falha ao enviar uma ou mais imagens.");
				}
			}

			if (replacementRequested) {
				data.images = {
					deleteMany: {},
					create: uploaded.map((image, position) => ({
						url: image.secure_url,
						publicId: image.public_id,
						position
					}))
				};
			}

			const post = await prisma.post.update({
				where: { id },
				data,
				include: postInclude
			});

			if (replacementRequested) {
				await Promise.allSettled(existing.images
					.filter((image) => image.publicId)
					.map((image) => cloudinary.uploader.destroy(image.publicId!)));
			}

			res.json({ post });
		} catch (error) {
			await Promise.allSettled(uploaded.map((image) => cloudinary.uploader.destroy(image.public_id)));
			next(error);
		}
	} catch (error) {
		next(error);
	}
});

// DELETE /api/posts/:id
postsRouter.delete("/:id", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const id = parseId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (id === null) return;

		const post = await prisma.post.findUnique({
			where: { id },
			select: { authorId: true, images: { select: { publicId: true } } }
		});
		if (!post) return res.status(404).json({ error: "Post não encontrado." });
		if (post.authorId !== user.id) {
			return res.status(403).json({ error: "Não tens permissão para eliminar este post." });
		}

		await prisma.post.delete({ where: { id } });
		await Promise.allSettled(post.images
			.filter((image) => image.publicId)
			.map((image) => cloudinary.uploader.destroy(image.publicId!)));
		res.status(204).end();
	} catch (error) {
		next(error);
	}
});

// POST /api/posts/:id/like
postsRouter.post("/:id/like", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const id = parseId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (id === null) return;

		const post = await prisma.post.findUnique({ where: { id }, select: { id: true } });
		if (!post) return res.status(404).json({ error: "Post não encontrado." });

		await prisma.like.upsert({
			where: { userId_postId: { userId: user.id, postId: id } },
			create: { userId: user.id, postId: id },
			update: {}
		});

		const likes = await prisma.like.count({ where: { postId: id } });
		res.status(201).json({ liked: true, likes });
	} catch (error) {
		next(error);
	}
});

// DELETE /api/posts/:id/like
postsRouter.delete("/:id/like", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const id = parseId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (id === null) return;

		await prisma.like.deleteMany({
			where: { userId: user.id, postId: id }
		});
		const likes = await prisma.like.count({ where: { postId: id } });
		res.json({ liked: false, likes });
	} catch (error) {
		next(error);
	}
});

// GET /api/posts/:id/comments
postsRouter.get("/:id/comments", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const id = parseId(req.params.id, res);
		if (id === null) return;

		const post = await prisma.post.findUnique({
			where: { id },
			select: {
				comments: {
					orderBy: { createdAt: "asc" },
					include: {
						author: { select: { id: true, username: true, avatarUrl: true } }
					}
				}
			}
		});
		if (!post) return res.status(404).json({ error: "Post não encontrado." });

		res.json({ comments: post.comments });
	} catch (error) {
		next(error);
	}
});

// POST /api/posts/:id/comments
postsRouter.post("/:id/comments", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const id = parseId(req.params.id, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (id === null) return;

		const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
		if (!content) return res.status(400).json({ error: "O comentário não pode estar vazio." });
		if (content.length > 500) {
			return res.status(400).json({ error: "O comentário pode ter no máximo 500 caracteres." });
		}

		const post = await prisma.post.findUnique({ where: { id }, select: { id: true } });
		if (!post) return res.status(404).json({ error: "Post não encontrado." });

		const comment = await prisma.comment.create({
			data: {
				content,
				postId: id,
				authorId: user.id
			},
			include: {
				author: { select: { id: true, username: true, avatarUrl: true } }
			}
		});

		res.status(201).json({ comment });
	} catch (error) {
		next(error);
	}
});

// DELETE /api/posts/:id/comments/:commentId
postsRouter.delete("/:id/comments/:commentId", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const postId = parseId(req.params.id, res);
		const commentId = parseId(req.params.commentId, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (postId === null || commentId === null) return;

		const comment = await prisma.comment.findUnique({
			where: { id: commentId },
			select: {
				id: true,
				postId: true,
				authorId: true,
				post: { select: { authorId: true } }
			}
		});
		if (!comment || comment.postId !== postId) {
			return res.status(404).json({ error: "Comentário não encontrado." });
		}
		if (comment.authorId !== user.id && comment.post.authorId !== user.id) {
			return res.status(403).json({ error: "Não tens permissão para eliminar este comentário." });
		}

		await prisma.comment.delete({ where: { id: commentId } });
		res.status(204).end();
	} catch (error) {
		next(error);
	}
});

// PATCH /api/posts/:id/comments/:commentId
postsRouter.patch("/:id/comments/:commentId", ensureAuth, async (req: Request, res: Response, next: NextFunction) => {
	try {
		const user = req.user;
		const postId = parseId(req.params.id, res);
		const commentId = parseId(req.params.commentId, res);
		if (!user) return res.status(401).json({ error: "Não autorizado" });
		if (postId === null || commentId === null) return;

		const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
		if (!content) return res.status(400).json({ error: "O comentário não pode estar vazio." });
		if (content.length > 500) {
			return res.status(400).json({ error: "O comentário pode ter no máximo 500 caracteres." });
		}

		const comment = await prisma.comment.findFirst({
			where: { id: commentId, postId },
			select: { authorId: true }
		});
		if (!comment) return res.status(404).json({ error: "Comentário não encontrado." });
		if (comment.authorId !== user.id) {
			return res.status(403).json({ error: "Não tens permissão para editar este comentário." });
		}

		const updated = await prisma.comment.update({
			where: { id: commentId },
			data: { content },
			include: {
				author: { select: { id: true, username: true, avatarUrl: true } }
			}
		});
		res.json({ comment: updated });
	} catch (error) {
		next(error);
	}
});

export default postsRouter;
