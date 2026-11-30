import { useMemo, useState } from 'react';
import { CalendarDays, Check, ListChecks, MessagesSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useClients, useCrudMutation, useTasks } from '../lib/queries';
import { PageHeader } from '../components/Layout';
import { DateField } from '../components/DateField';
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBlock, Field, Input, LoadingBlock, Modal, Segmented,
  Select, Textarea, Toggle, useToast,
} from '../components/ui';
import { formatDate, formatDateTime, todayIso } from '../lib/format';
import { DiscutieCerere } from '../components/DiscutieCerere';
import { PRIORITY, options } from '../lib/labels';
import { cn } from '../lib/cn';
import type { Task } from '../lib/types';

function TaskForm({ open, onClose, task }: { open: boolean; onClose: () => void; task?: Task | null }) {
  const toast = useToast();
  const { data: clients = [] } = useClients();
  const [form, setForm] = useState<Partial<Task>>(
    task ?? {
      title: '',
      details: '',
      dueDate: todayIso(),
      priority: 'MEDIUM',
      clientId: null,
      done: false,
      // un task pe un client e, implicit, o discutie pe care o vede si el
      sharedWithClient: true,
    },
  );
  const [error, setError] = useState('');
  const mutation = useCrudMutation((data: Partial<Task>) =>
    task ? api.put(`/tasks/${task.id}`, data) : api.post('/tasks', data),
  );

  const set = (key: keyof Task, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <Modal open={open} onClose={onClose} title={task ? 'Editează task-ul' : 'Task nou'}>
      <div className="flex flex-col gap-4">
        <Field label="Titlu *">
          <Input value={form.title ?? ''} onChange={(e) => set('title', e.target.value)} placeholder="De trimis oferta pentru…" />
        </Field>
        <Field label="Detalii">
          <Textarea value={form.details ?? ''} onChange={(e) => set('details', e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Client">
            <Select
              value={form.clientId ?? ''}
              onChange={(e) => set('clientId', e.target.value || null)}
              options={[{ value: '', label: '— fără client —' }, ...clients.map((c) => ({ value: c.id, label: c.company || c.name }))]}
            />
          </Field>
          <Field label="Termen">
            <DateField value={form.dueDate ?? ''} onChange={(iso) => set('dueDate', iso || null)} />
          </Field>
        </div>
        <Field label="Prioritate">
          <Select value={form.priority ?? 'MEDIUM'} onChange={(e) => set('priority', e.target.value)} options={options(PRIORITY)} />
        </Field>

        {form.clientId && (
          <Toggle
            checked={form.sharedWithClient ?? true}
            onChange={(value) => set('sharedWithClient', value)}
            label="Vizibil pentru client"
            hint="Apare în portalul lui ca o discuție nouă și primește un email. Dezactivează pentru notițele tale."
          />
        )}
      </div>

      {error && <div className="mt-4"><ErrorBlock message={error} /></div>}

      <div className="mt-6 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Anulează</Button>
        <Button
          loading={mutation.isPending}
          onClick={async () => {
            setError('');
            if (!form.title?.trim()) return setError('Titlul este obligatoriu');
            try {
              await mutation.mutateAsync(form);
              toast(task ? 'Task actualizat' : 'Task adăugat');
              onClose();
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Eroare la salvare');
            }
          }}
        >
          {task ? 'Salvează' : 'Adaugă task'}
        </Button>
      </div>
    </Modal>
  );
}

export function Tasks() {
  const [filter, setFilter] = useState<'OPEN' | 'DONE' | 'ALL'>('OPEN');
  const [editing, setEditing] = useState<Task | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [discutie, setDiscutie] = useState<string | null>(null);
  const toast = useToast();

  const { data: tasks = [], isLoading, error } = useTasks();
  const update = useCrudMutation((input: { id: string; data: Partial<Task> }) => api.put(`/tasks/${input.id}`, input.data));
  const remove = useCrudMutation((id: string) => api.del(`/tasks/${id}`));

  const filtered = useMemo(
    () => tasks.filter((t) => (filter === 'ALL' ? true : filter === 'DONE' ? t.done : !t.done)),
    [tasks, filter],
  );
  const today = todayIso();

  return (
    <div className="animate-fade-up">
      <PageHeader title="Task-uri" subtitle="Lucruri de făcut, cu sau fără legătură cu un client">
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing(null)}>Task nou</Button>
      </PageHeader>

      <Card className="mb-4">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'OPEN', label: 'De făcut', count: tasks.filter((t) => !t.done).length },
            { value: 'DONE', label: 'Finalizate', count: tasks.filter((t) => t.done).length },
            { value: 'ALL', label: 'Toate', count: tasks.length },
          ]}
        />
      </Card>

      {isLoading ? (
        <LoadingBlock />
      ) : error ? (
        <ErrorBlock message={error instanceof Error ? error.message : 'Eroare la încărcare'} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-6 w-6" />}
          title="Nimic pe listă"
          message="Adaugă un task ca să nu-ți scape nimic."
          action={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing(null)}>Task nou</Button>}
        />
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((task) => {
            const late = !task.done && task.dueDate && task.dueDate < today;
            return (
              <Card key={task.id} className="flex items-start gap-3 p-4">
                <button
                  onClick={() => update.mutate({ id: task.id, data: { done: !task.done } })}
                  className={cn(
                    'mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg border-2 transition',
                    task.done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 hover:border-indigo-400',
                  )}
                  aria-label={task.done ? 'Marchează nefinalizat' : 'Marchează finalizat'}
                >
                  {task.done && <Check className="h-4 w-4" strokeWidth={3} />}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className={cn('text-sm font-bold', task.done ? 'text-slate-400 line-through' : 'text-slate-800')}>
                      {task.title}
                    </p>
                    <Badge className={PRIORITY[task.priority].chip}>{PRIORITY[task.priority].text}</Badge>
                    {task.client && <Badge>{task.client.company || task.client.name}</Badge>}
                    {task.pluginKey && <Badge className="bg-sky-100 text-sky-700">Cerere plugin</Badge>}
                    {task.fromPortal && (
                      <>
                        <Badge
                          className={
                            task.requestKind === 'URGENT'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-indigo-50 text-indigo-700'
                          }
                        >
                          {task.requestKind === 'URGENT' ? 'Cerere rapidă · 12h' : 'Cerere din portal · 24h'}
                        </Badge>
                        {task.dueAt && !task.done && (
                          <Badge
                            className={
                              new Date(task.dueAt) < new Date()
                                ? 'bg-red-100 text-red-700'
                                : 'bg-slate-100 text-slate-600'
                            }
                          >
                            răspuns până pe {formatDateTime(task.dueAt)}
                          </Badge>
                        )}
                      </>
                    )}
                    {!task.fromPortal && task.sharedWithClient && task.client && (
                      <Badge className="bg-violet-100 text-violet-700">Vizibil în portal</Badge>
                    )}
                    {(task.fromPortal || (task.sharedWithClient && task.client)) && (
                      <button
                        onClick={() => setDiscutie(task.id)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white transition hover:brightness-110"
                      >
                        <MessagesSquare className="h-3.5 w-3.5" />
                        Discuție
                        {(task.messages ?? []).some((m) => m.author === 'CLIENT' && !m.readByAdmin) && (
                          <span className="h-1.5 w-1.5 rounded-full bg-white" />
                        )}
                      </button>
                    )}
                  </div>
                  {task.details && (
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-500">
                      {task.details}
                    </p>
                  )}
                  {task.dueDate && (
                    <p className={cn('mt-1 flex items-center gap-1.5 text-xs font-medium', late ? 'text-red-600' : 'text-slate-400')}>
                      <CalendarDays className="h-3.5 w-3.5" /> {formatDate(task.dueDate)}
                      {late && ' · depășit'}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button onClick={() => setEditing(task)} className="rounded-xl p-2 text-slate-400 transition hover:bg-indigo-50 hover:text-indigo-600" aria-label="Editează">
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button onClick={() => setDeleting(task)} className="rounded-xl p-2 text-slate-400 transition hover:bg-red-50 hover:text-red-600" aria-label="Șterge">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editing !== undefined && <TaskForm open onClose={() => setEditing(undefined)} task={editing} />}
      {discutie && <DiscutieCerere taskId={discutie} onClose={() => setDiscutie(null)} />}

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Ștergi task-ul?"
        message={`„${deleting?.title}" va fi șters definitiv.`}
        loading={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          await remove.mutateAsync(deleting.id);
          toast('Task șters');
          setDeleting(null);
        }}
      />
    </div>
  );
}
