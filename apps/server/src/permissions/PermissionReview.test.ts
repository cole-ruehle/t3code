import { ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";

import { aggregateDenials } from "./PermissionReview.ts";

it("lists each signature once with its count, threads, projects and newest example", () => {
  const project = ProjectId.make("project-a");
  const [first, second] = [ThreadId.make("thread-1"), ThreadId.make("thread-2")];
  const denial = (signature: string, threadId: ThreadId, example: string) => ({
    signature,
    threadId,
    projectId: project,
    example,
  });
  // Newest first, as the denials table reads them.
  const entries = aggregateDenials([
    denial("Bash(git push:*)", second, "git push origin feature"),
    denial("WebFetch(domain:stripe.com)", first, "https://stripe.com"),
    denial("Bash(git push:*)", first, "git push"),
    denial("Bash(git push:*)", first, "git push"),
  ]);
  expect(entries).toEqual([
    {
      signature: "Bash(git push:*)",
      count: 3,
      example: "git push origin feature",
      threadIds: [second, first],
      projectIds: [project],
    },
    {
      signature: "WebFetch(domain:stripe.com)",
      count: 1,
      example: "https://stripe.com",
      threadIds: [first],
      projectIds: [project],
    },
  ]);
});
