"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import { ToolDetails, type ToolCardData } from "@/components/tool-card";
import { ToolForm } from "@/components/tool-form";
import { Badge, Button, Card, EmptyState, ErrorText, LoadingRows, PageHeader } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

export default function MyListingsPage() {
  const tools = useQuery(api.tools.mine);
  const createTool = useMutation(api.tools.create);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you are willing to lend. Only you can edit or delete them."
        action={!adding && <Button onClick={() => setAdding(true)}>List a tool</Button>}
      />
      {adding && (
        <Card className="mb-6">
          <h2 className="mb-4 font-semibold">List a tool</h2>
          <ToolForm
            idPrefix="new-tool"
            submitLabel="Publish listing"
            onSubmit={async (values) => {
              await createTool(values);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        </Card>
      )}
      {tools === undefined ? (
        <LoadingRows />
      ) : tools.length === 0 ? (
        !adding && (
          <EmptyState title="You have not listed anything yet">
            Lend a tool you rarely use and help a neighbor out.
          </EmptyState>
        )
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {tools.map((tool) => (
            <ListingCard key={tool.id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}

function ListingCard({ tool }: { tool: ToolCardData }) {
  const [editing, setEditing] = useState(false);
  const updateTool = useMutation(api.tools.update);
  const removeTool = useMutation(api.tools.remove);
  const removal = useSubmit(removeTool);

  if (editing) {
    return (
      <Card>
        <ToolForm
          idPrefix={`edit-${tool.id}`}
          initial={{
            name: tool.name,
            category: tool.category,
            condition: tool.condition,
            description: tool.description,
          }}
          submitLabel="Save changes"
          onSubmit={async (values) => {
            await updateTool({ toolId: tool.id, ...values });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </Card>
    );
  }

  async function onDelete() {
    if (window.confirm(`Delete "${tool.name}"? Pending requests will be cancelled.`)) {
      await removal.run({ toolId: tool.id });
    }
  }

  return (
    <Card className="flex flex-col">
      <ToolDetails tool={tool} />
      {tool.pendingRequestCount > 0 && (
        <Link href="/dashboard/incoming" className="mt-3">
          <Badge tone="blue">
            {tool.pendingRequestCount} pending request{tool.pendingRequestCount > 1 ? "s" : ""}
          </Badge>
        </Link>
      )}
      <div className="mt-auto flex gap-2 pt-4">
        <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
          Edit
        </Button>
        <Button size="sm" variant="danger" onClick={onDelete} disabled={removal.pending}>
          Delete
        </Button>
      </div>
      <ErrorText>{removal.error}</ErrorText>
    </Card>
  );
}
