import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError, HttpError, jsonOk } from "@/lib/http";
import { retrieveRoomCitations } from "@/lib/rag";

export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room } = await requireRoomAccess(user.id, roomId, "room:view");

    const url = new URL(req.url);
    const query = url.searchParams.get("q")?.trim();
    if (!query) throw new HttpError(400, "Query param ?q= is required", "MISSING_QUERY");

    const citations = await retrieveRoomCitations({
      workspaceId: room.workspaceId,
      roomId: room.id,
      userId: user.id,
      query,
      topK: 5,
      includePrivate: true,
    });

    return jsonOk({ roomId: room.id, workspaceId: room.workspaceId, citations });
  } catch (err) {
    return handleApiError(err);
  }
}
