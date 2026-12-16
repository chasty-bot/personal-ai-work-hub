import { createFileRoute } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";

import { ToneBadge } from "@/components/badges";
import { DemoBadge, DemoSourceNote } from "@/components/demo-badge";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { pageHead } from "@/lib/head";
import { useAppData } from "@/lib/store";
import { COMPANY_KIND_LABELS, type Company, type CompanyKind } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/companies")({
  head: () => pageHead("公司／診所管理", "新增、編輯、啟用與停用公司及診所。"),
  component: CompaniesPage,
});

function CompanyFormDialog({ company, onClose }: { company: Company | null; onClose: () => void }) {
  const { companies, saving, addCompany, renameCompany } = useAppData();
  const [name, setName] = useState(company?.name ?? "");
  const [kind, setKind] = useState<CompanyKind>(company?.kind ?? "company");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") return setError("請輸入名稱");
    if (companies.some((c) => c.name === trimmed && c.id !== company?.id))
      return setError("已有相同名稱的公司或診所");
    setError(null);
    const saved = company
      ? await renameCompany(company.id, trimmed)
      : await addCompany({ name: trimmed, kind });
    if (!saved) return;
    toast.success(company ? "名稱已更新" : "已新增");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {company ? "編輯公司／診所" : "新增公司／診所"}
            {company ? <DemoBadge id={company.id} /> : null}
          </DialogTitle>
          <DialogDescription>
            {company
              ? "可修改名稱；類別在新增後不可更改。"
              : "新增後即為啟用狀態，可在清單中停用。"}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="company-name">名稱</Label>
            <Input
              id="company-name"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="company-kind">類別</Label>
            <Select
              value={kind}
              disabled={company !== null}
              onValueChange={(v) => setKind(v as CompanyKind)}
            >
              <SelectTrigger id="company-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="company">{COMPANY_KIND_LABELS.company}</SelectItem>
                <SelectItem value="clinic">{COMPANY_KIND_LABELS.clinic}</SelectItem>
              </SelectContent>
            </Select>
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

function CompaniesPage() {
  const { companies, currentUser, saving, setCompanyActive } = useAppData();
  // Only admins may add or change organisations; the database enforces the same.
  const isAdmin = currentUser?.role === "admin";
  const [editing, setEditing] = useState<Company | "new" | null>(null);

  return (
    <div>
      <PageHeader
        title="公司／診所管理"
        description="停用後不可新增任務或新加入人員；既有任務與人員仍保留，可繼續處理。"
        actions={
          isAdmin ? (
            <Button onClick={() => setEditing("new")}>
              <Plus className="h-4 w-4" />
              新增公司／診所
            </Button>
          ) : undefined
        }
      />
      {!isAdmin ? (
        <p className="mb-4 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
          這裡只顯示您可存取的公司與診所；新增、編輯與停用僅限管理者。
        </p>
      ) : null}

      <DemoSourceNote />
      <Card className="overflow-hidden shadow-(--shadow-card)">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名稱</TableHead>
                <TableHead>類別</TableHead>
                <TableHead>狀態</TableHead>
                {isAdmin ? <TableHead className="text-right">操作</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {companies.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={isAdmin ? 4 : 3}
                    className="py-10 text-center text-muted-foreground"
                  >
                    目前沒有可顯示的公司或診所
                  </TableCell>
                </TableRow>
              ) : (
                companies.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <p className="flex min-w-0 items-center gap-1.5 font-medium">
                        <span className="truncate">{c.name}</span>
                        <DemoBadge id={c.id} />
                      </p>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {COMPANY_KIND_LABELS[c.kind]}
                    </TableCell>
                    <TableCell>
                      <ToneBadge tone={c.active ? "success" : "muted"}>
                        {c.active ? "啟用" : "已停用"}
                      </ToneBadge>
                    </TableCell>
                    {isAdmin ? (
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Switch
                            aria-label={`${c.name}：啟用`}
                            checked={c.active}
                            disabled={saving}
                            onCheckedChange={(next) => {
                              void setCompanyActive(c.id, next).then((ok) => {
                                if (ok) toast.success(next ? "已啟用" : "已停用");
                              });
                            }}
                          />
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`編輯 ${c.name}`}
                            onClick={() => setEditing(c)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {editing ? (
        <CompanyFormDialog
          company={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
