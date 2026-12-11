import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ToneBadge } from "@/components/badges";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { PERMISSIONS, ROLE_LABELS, type Member, type MemberInput, type MemberRole } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/members")({
  head: () => pageHead("權限管理", "管理管理者與使用者，並設定各工作職位的權限。"),
  component: MembersPage,
});

function MemberFormDialog({ member, onClose }: { member: Member | null; onClose: () => void }) {
  const { positions, companies, currentUser, saving, addMember, updateMember } = useAppData();
  // Only admins may change a person's role or company access; the database enforces the same.
  const isAdmin = currentUser?.role === "admin";
  const [form, setForm] = useState<MemberInput>(() => {
    if (member) {
      const { id: _id, ...rest } = member;
      return rest;
    }
    return {
      name: "",
      email: "",
      role: "user",
      positionId: positions[0]?.id ?? "",
      active: true,
      companyIds: [],
    };
  });
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input = { ...form, name: form.name.trim(), email: form.email.trim() };
    if (input.name === "") return setError("請輸入姓名");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) return setError("請輸入有效的電子郵件");
    if (input.positionId === "") return setError("請選擇職位");
    setError(null);
    const saved = member ? await updateMember(member.id, input) : await addMember(input);
    if (!saved) return;
    toast.success(member ? "人員資料已更新" : "人員已新增");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{member ? "編輯人員" : "新增人員"}</DialogTitle>
          <DialogDescription>
            管理者擁有全部權限；使用者依職位取得權限，且只能看到被授權的公司。對方以這個電子郵件登入後即可使用。
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="member-name">姓名</Label>
            <Input
              id="member-name"
              value={form.name}
              maxLength={50}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              autoFocus
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="member-email">電子郵件</Label>
            <Input
              id="member-email"
              type="email"
              value={form.email}
              maxLength={255}
              onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="member-role">身分</Label>
              <Select
                value={form.role}
                disabled={!isAdmin}
                onValueChange={(v) => setForm((f) => ({ ...f, role: v as MemberRole }))}
              >
                <SelectTrigger id="member-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">{ROLE_LABELS.admin}</SelectItem>
                  <SelectItem value="user">{ROLE_LABELS.user}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="member-position">職位</Label>
              <Select
                value={form.positionId}
                onValueChange={(v) => setForm((f) => ({ ...f, positionId: v }))}
              >
                <SelectTrigger id="member-position">
                  <SelectValue placeholder="請選擇" />
                </SelectTrigger>
                <SelectContent>
                  {positions.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium">可存取的公司與診所</legend>
            {form.role === "admin" ? (
              <p className="text-sm text-muted-foreground">管理者可存取全部公司與診所。</p>
            ) : (
              companies.map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={form.companyIds.includes(c.id)}
                    onCheckedChange={(checked) =>
                      setForm((f) => ({
                        ...f,
                        companyIds:
                          checked === true
                            ? [...f.companyIds, c.id]
                            : f.companyIds.filter((id) => id !== c.id),
                      }))
                    }
                  />
                  {c.name}
                </label>
              ))
            )}
          </fieldset>
          <div className="flex items-center justify-between rounded-md border px-3 py-2">
            <Label htmlFor="member-active">啟用帳號</Label>
            <Switch
              id="member-active"
              checked={form.active}
              onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "儲存中…" : "儲存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MembersPage() {
  const {
    members,
    positions,
    companies,
    currentUserId,
    saving,
    can,
    deleteMember,
    addPosition,
    deletePosition,
    togglePermission,
  } = useAppData();
  const canManage = can("member_manage");
  const [editing, setEditing] = useState<Member | "new" | null>(null);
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
        description="管理者擁有全部權限；使用者依所屬職位取得權限。"
        actions={
          <Button onClick={() => setEditing("new")} disabled={!canManage}>
            <Plus className="h-4 w-4" />
            新增人員
          </Button>
        }
      />
      {!canManage ? (
        <p className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
          目前身分沒有管理人員與職位的權限，僅能檢視。
        </p>
      ) : null}

      <Tabs defaultValue="members">
        <TabsList>
          <TabsTrigger value="members">人員</TabsTrigger>
          <TabsTrigger value="positions">職位權限</TabsTrigger>
        </TabsList>

        <TabsContent value="members">
          <Card className="overflow-hidden shadow-(--shadow-card)">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>姓名</TableHead>
                    <TableHead className="hidden md:table-cell">電子郵件</TableHead>
                    <TableHead>身分</TableHead>
                    <TableHead className="hidden sm:table-cell">職位</TableHead>
                    <TableHead className="hidden lg:table-cell">可存取公司</TableHead>
                    <TableHead>狀態</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {members.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell>
                        <p className="font-medium">{m.name}</p>
                        <p className="text-xs text-muted-foreground sm:hidden">
                          {positions.find((p) => p.id === m.positionId)?.name ?? "未設定職位"}
                        </p>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground md:table-cell">
                        {m.email}
                      </TableCell>
                      <TableCell>
                        <ToneBadge tone={m.role === "admin" ? "info" : "muted"}>
                          {ROLE_LABELS[m.role]}
                        </ToneBadge>
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap sm:table-cell">
                        {positions.find((p) => p.id === m.positionId)?.name ?? "未設定職位"}
                      </TableCell>
                      <TableCell className="hidden max-w-64 text-sm text-muted-foreground lg:table-cell">
                        {m.role === "admin"
                          ? "全部"
                          : companies
                              .filter((c) => m.companyIds.includes(c.id))
                              .map((c) => c.name)
                              .join("、") || "尚未指定"}
                      </TableCell>
                      <TableCell>
                        <ToneBadge tone={m.active ? "success" : "muted"}>
                          {m.active ? "啟用" : "停用"}
                        </ToneBadge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`編輯 ${m.name}`}
                            disabled={!canManage}
                            onClick={() => setEditing(m)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`刪除 ${m.name}`}
                            disabled={!canManage || saving || m.id === currentUserId}
                            onClick={() => {
                              void deleteMember(m.id).then((ok) => {
                                if (ok) toast.success("人員已刪除");
                              });
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="positions">
          <Card className="overflow-hidden shadow-(--shadow-card)">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>職位</TableHead>
                    {PERMISSIONS.map((p) => (
                      <TableHead key={p.key} className="whitespace-nowrap text-center">
                        {p.label}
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
                        <TableCell className="whitespace-nowrap font-medium">{position.name}</TableCell>
                        {PERMISSIONS.map((p) => (
                          <TableCell key={p.key} className="text-center">
                            <Checkbox
                              aria-label={`${position.name}：${p.label}`}
                              checked={position.permissions.includes(p.key)}
                              disabled={!canManage || saving}
                              onCheckedChange={() => void togglePermission(position.id, p.key)}
                            />
                          </TableCell>
                        ))}
                        <TableCell className="text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`刪除職位 ${position.name}`}
                            title={inUse ? "仍有人員屬於此職位，無法刪除" : undefined}
                            disabled={!canManage || saving || inUse}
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
              disabled={!canManage}
              onChange={(e) => setNewPosition(e.target.value)}
            />
            <Button type="submit" variant="outline" disabled={!canManage || newPosition.trim() === ""}>
              新增職位
            </Button>
          </form>
        </TabsContent>
      </Tabs>

      {editing ? (
        <MemberFormDialog member={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      ) : null}
    </div>
  );
}
