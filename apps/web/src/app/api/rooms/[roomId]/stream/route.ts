import { requireRoomAccess, requireUser } from "@/lib/auth";
import { handleApiError } from "@/lib/http";
import { getRealtimeAdapter, roomChannel, whisperChannel } from "@/lib/realtime";

export async function GET(
  req: Request,
  context: { params: Promise<{ roomId: string }> },
) {
  try {
    const user = await requireUser(req);
    const { roomId } = await context.params;
    const { room, role } = await requireRoomAccess(user.id, roomId, "room:view");

    const rt = getRealtimeAdapter();
    rt.upsertPresence(room.id, {
      userId: user.id,
      displayName: user.displayName,
      handle: user.handle,
      avatarColor: user.avatarColor,
      role,
      typing: false,
      lastSeenAt: new Date().toISOString(),
    });

    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const emit = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // Closed
          }
        };

        emit("ready", {
          roomId: room.id,
          workspaceId: room.workspaceId,
          driver: rt.driverName,
          presence: rt.getPresence(room.id),
        });

        const unsubRoom = rt.subscribe(roomChannel(room.workspaceId, room.id), (ev) => {
          emit(ev.type, ev);
        });
        const unsubWhisper = rt.subscribe(whisperChannel(room.id, user.id), (ev) => {
          emit(ev.type, ev);
        });

        heartbeat = setInterval(() => {
          emit("ping", { ts: Date.now() });
        }, 15_000);

        cleanup = () => {
          unsubRoom();
          unsubWhisper();
          if (heartbeat) clearInterval(heartbeat);
        };

        req.signal.addEventListener("abort", () => {
          if (cleanup) cleanup();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        });
      },
      cancel() {
        if (cleanup) cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
