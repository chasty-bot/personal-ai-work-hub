import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { DemoBadge } from "@/components/demo-badge";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AI_DISABLED_MESSAGE, canEditPermission } from "@/lib/ai-features";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { PERMISSIONS } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/permissions")({
  head: () => pageHead("權限管理", "設定各工作職位的權限。僅限管理者。"),
  component: PermissionsPage,
});

function PermissionsPage() {
  const { currentUser } = useAppData();
  const navigate = useNavigate();
  const isAdmin = currentUser?.role === "admin" && currentUser.active;

  // Anyone but an admin is told so and sent back to the overview; nothing of the page is drawn,
  // and what other positions grant was never loaded for them (see loadAppState).
  useEffect(() => {
    if (isAdmin) return;
    toast.error("沒有權限查看權限管理");
    void navigate({ to: "/", replace: true });
  }, [isAdmin, navigate]);

  if (!isAdmin) {
    return (
      <p role="alert" className="rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
        沒有權限查看這個頁面，正在返回工作總覽。
      </p>
    );
  }
  return <PermissionsTable />;
}

function PermissionsTable() {
  const { positions, members, saving, addPosition, deletePosition, togglePermission } =
    useAppData();
  const [newPosition, setNewPosition] = useState("");

  const submitPosition = async (e: FormEvent) => {
    e.preventDefault();
    const name = newPosition.trim();
    if (name === "") return;
    if (positions.some((p) => p.name === name)) {
      toast.error("已有相同名稱的職位");
      return;
    }
    if (!(await addPosition(name))) return;
    setNewPosition("");
    toast.success("職位已新增");
  };

  return (
    <div>
      <PageHeader
        title="權限管理"
        description="管理者擁有全部權限；使用者依所屬職位取得下列權限。"
      />
      <p className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
        標示「{AI_DISABLED_MESSAGE}」的權限保留原有設定，目前僅供檢視，無法授予、撤銷或變更。
      </p>

      <Card className="overflow-hidden shadow-(--shadow-card)">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>職位</TableHead>
                {PERMISSIONS.map((p) => (
                  <TableHead key={p.key} className="whitespace-nowrap text-center">
                    {p.label}
                    {canEditPermission(p.key) ? null : (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {AI_DISABLED_MESSAGE}
                      </span>
                    )}
                  </TableHead>
                ))}
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {positions.map((position) => {
                const inUse = members.some((m) => m.positionId === position.id);
                return (
                  <TableRow key={position.id}>
                    <TableCell className="whitespace-nowrap font-medium">
                      <span className="flex items-center gap-1.5">
                        {position.name}
                        <DemoBadge id={position.id} />
                      </span>
                    </TableCell>
                    {PERMISSIONS.map((p) => {
                      const editable = canEditPermission(p.key);
                      return (
                        <TableCell key={p.key} className="text-center">
                          <Checkbox
                            aria-label={
                              editable
                                ? `${position.name}：${p.label}`
                                : `${position.name}：${p.label}（${AI_DISABLED_MESSAGE}，僅供檢視）`
                            }
                            checked={position.permissions.includes(p.key)}
                            disabled={!editable || saving}
                            onCheckedChange={() => {
                              if (editable) void togglePermission(position.id, p.key);
                            }}
                          />
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`刪除職位 ${position.name}`}
                        title={inUse ? "仍有人員屬於此職位，無法刪除" : undefined}
                        disabled={saving || inUse}
                        onClick={() => {
                          void deletePosition(position.id).then((ok) => {
                            if (ok) toast.success("職位已刪除");
                          });
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </Card>
      <form onSubmit={(e) => void submitPosition(e)} className="mt-4 flex max-w-md gap-2">
        <Input
          aria-label="新職位名稱"
          placeholder="新職位名稱，例如：採購專員"
          className="bg-card"
          value={newPosition}
          maxLength={30}
          onChange={(e) => setNewPosition(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={newPosition.trim() === ""}>
          新增職位
        </Button>
      </form>
    </div>
  );
}
