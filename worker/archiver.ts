import { PreviewArchiver } from "./preview-archiver";
import {
  cleanupArchivedPreview,
  enqueuePreviewCleanup,
  reconcilePreviewArchives,
  type PreviewEnv,
  type PreviewTask,
} from "./previews";

interface ArchiverEnv extends PreviewEnv {
  PREVIEW_ARCHIVER?: DurableObjectNamespace<PreviewArchiver>;
}

// Optional Worker for Workers Paid. It compresses builds that the publisher uploaded as individual files.
const archiver = {
  async scheduled(_controller: unknown, env: ArchiverEnv, ctx: Pick<ExecutionContext, "waitUntil">): Promise<void> {
    ctx.waitUntil(reconcilePreviewArchives(env));
  },

  async queue(batch: MessageBatch<PreviewTask>, env: ArchiverEnv): Promise<void> {
    for (const message of batch.messages) {
      const task = message.body;
      if (task?.schemaVersion !== 1 || !/^[0-9]+:[0-9]+$/.test(task.buildId) ||
          (task.type !== "archive-preview" && task.type !== "cleanup-preview")) {
        message.ack();
        continue;
      }
      if (task.type === "cleanup-preview") {
        await cleanupArchivedPreview(env, task.buildId);
        message.ack();
        continue;
      }
      if (!env.PREVIEW_ARCHIVER) throw new Error("The preview archive container is not configured.");
      const result = await env.PREVIEW_ARCHIVER.getByName("preview-archiver").archive(task.buildId);
      if (result !== "skipped") await enqueuePreviewCleanup(env, task.buildId);
      message.ack();
    }
  },
};

export { PreviewArchiver };
export default archiver;
