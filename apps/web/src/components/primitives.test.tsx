import { fireEvent, render, screen } from "@testing-library/react";
import { AlertTriangle, Inbox } from "lucide-react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { EmptyState, ErrorState, LoadingState } from "./feedback";
import { PageHeader } from "./layout";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  IconButton,
  Input,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  TooltipProvider,
} from "./ui";

describe("Phase 12 UI and feedback primitives", () => {
  it("renders StatusBadge with tone attribute, icon, and explicit text", () => {
    const { rerender, container } = render(<StatusBadge tone="success" label="Completed" />);
    expect(container.querySelector("[data-tone='success']")).toBeInTheDocument();
    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(screen.getByText("Completed")).toBeInTheDocument();

    rerender(<StatusBadge tone="error" label="Failed" />);
    expect(container.querySelector("[data-tone='error']")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();

    rerender(<StatusBadge tone="warning" label="Warning" icon={AlertTriangle} />);
    expect(container.querySelector("[data-tone='warning']")).toBeInTheDocument();
    expect(screen.getByText("Warning")).toBeInTheDocument();

    rerender(<StatusBadge tone="info" label="Information" />);
    expect(container.querySelector("[data-tone='info']")).toBeInTheDocument();
    expect(screen.getByText("Information")).toBeInTheDocument();
  });

  it("renders Button, IconButton, Input, and Textarea primitives accessibly", () => {
    render(
      <TooltipProvider>
        <Button variant="primary">Save</Button>
        <IconButton aria-label="Refresh" tooltip="Refresh view">
          <Inbox />
        </IconButton>
        <Input aria-label="Endpoint" mono defaultValue="https://example.invalid" />
        <Textarea aria-label="Notes" mono defaultValue="{}" />
      </TooltipProvider>,
    );

    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Endpoint" })).toHaveClass("font-mono");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveClass("font-mono");
  });

  it("supports accessible Dialog and Tabs interactions", () => {
    render(
      <div>
        <Tabs defaultValue="setup">
          <TabsList>
            <TabsTrigger value="setup">Setup</TabsTrigger>
            <TabsTrigger value="data">Data</TabsTrigger>
          </TabsList>
          <TabsContent value="setup">Setup content</TabsContent>
          <TabsContent value="data">Data content</TabsContent>
        </Tabs>

        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Open modal</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Confirm action</DialogTitle>
            <DialogDescription>Dialog body text.</DialogDescription>
          </DialogContent>
        </Dialog>
      </div>,
    );

    expect(screen.getByText("Setup content")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Data" }));
    fireEvent.click(screen.getByRole("tab", { name: "Data" }));
    expect(screen.getByText("Data content")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open modal" }));
    expect(screen.getByRole("dialog", { name: "Confirm action" })).toBeInTheDocument();
  });

  it("renders feedback states and PageHeader breadcrumbs/actions", () => {
    render(
      <MemoryRouter>
        <PageHeader
          title="Detail View"
          breadcrumbs={[{ label: "Overview", to: "/" }]}
          metadata={<StatusBadge tone="neutral" label="Draft" />}
          actions={<Button variant="secondary">Action</Button>}
        />
        <EmptyState
          icon={Inbox}
          title="Nothing here"
          description="No items are present yet."
          action={<Button variant="primary">Retry</Button>}
        />
        <LoadingState label="Loading data" description="Please wait." />
        <ErrorState title="Request failed" description="Unable to load resource." />
      </MemoryRouter>,
    );

    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("heading", { level: 1, name: "Detail View" })).toBeInTheDocument();
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading data");
    expect(screen.getByRole("alert")).toHaveTextContent("Request failed");
  });
});
