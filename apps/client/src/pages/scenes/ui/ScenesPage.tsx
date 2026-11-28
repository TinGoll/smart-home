import { useState } from 'react';
import type { Scene, SceneDraft, SceneRun } from '@smart-home/shared';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogTitle from '@mui/material/DialogTitle';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useHomeSettings } from '@/shared/api/home-settings';
import { deleteScene, runScene, saveScene, SceneRequestError, useScenes } from '@/shared/api/scenes';
import { useDeviceStream } from '@/shared/api/use-device-stream';
import { deviceCommandLabels, powerActionLabels } from '@/shared/ui/device-command-labels';
import { HomeHeader } from '@/widgets/home-header';
import { SceneForm } from './SceneForm';

export function ScenesPage() {
  const { data: scenes, error, mutate } = useScenes();
  const { data: home } = useHomeSettings();
  const { devices, status } = useDeviceStream();
  const [editor, setEditor] = useState<Scene | 'new'>();
  const [operation, setOperation] = useState<'editing' | { sceneId: string }>();
  const [operationError, setOperationError] = useState<string>();
  const [toDelete, setToDelete] = useState<Scene>();
  const [result, setResult] = useState<SceneRun>();
  const busy = operation !== undefined;
  const deviceNames = new Map(devices.map(({ id, friendlyName }) => [id, friendlyName]));
  for (const { deviceId, displayName } of home?.devicePreferences ?? []) {
    if (displayName) deviceNames.set(deviceId, displayName);
  }
  const deviceLabel = (id: string) => deviceNames.get(id) ?? id;

  async function editScene(write: () => Promise<void>, closeEditor: boolean): Promise<void> {
    if (busy) return;
    setOperation('editing');
    setOperationError(undefined);
    try {
      await write();
      await mutate();
      if (closeEditor) setEditor(undefined);
    } catch (error) {
      if (error instanceof SceneRequestError && error.status === 409) {
        setOperationError('Можно сохранить до 32 сцен.');
      } else if (error instanceof SceneRequestError && (error.status === 400 || error.status === 404)) {
        setOperationError('Проверьте название сцены и действия для выбранных устройств.');
        await mutate();
      } else {
        setOperationError('Не удалось подтвердить сохранение изменений.');
      }
    } finally {
      setOperation(undefined);
    }
  }

  async function startScene(id: string): Promise<void> {
    if (busy) return;
    setOperation({ sceneId: id });
    setResult(undefined);
    setOperationError(undefined);
    try {
      setResult(await runScene(id));
    } catch (error) {
      if (error instanceof SceneRequestError && error.status === 409) {
        setOperationError('Дождитесь завершения текущего запуска сцены.');
      } else {
        setOperationError('Не удалось получить результат запуска. Проверьте состояние устройств на «Обзоре».');
      }
    } finally {
      setOperation(undefined);
    }
  }

  return (
    <>
      <HomeHeader />
      <Container component="main" maxWidth="lg" sx={{ py: { xs: 4, md: 7 } }}>
        <Stack spacing={3}>
          <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'start', sm: 'center' }}
            justifyContent="space-between" spacing={2}>
            <Typography component="h1" variant="h3" sx={{ fontWeight: 700, fontSize: { xs: '2rem', md: '2.625rem' } }}>
              Сцены
            </Typography>
            {scenes && !editor && (
              <Button variant="contained" disabled={busy} onClick={() => setEditor('new')}>Новая сцена</Button>
            )}
          </Stack>
          {error && <Alert severity="error" action={<Button color="inherit" onClick={() => void mutate()}>Повторить</Button>}>
            Не удалось загрузить сцены.
          </Alert>}
          {operationError && <Alert severity="error">{operationError}</Alert>}
          {!scenes && !error && <Typography role="status" color="text.secondary">Загружаем сцены…</Typography>}
          {editor && (
            <>
              {status !== 'live' && <Typography role="status" color="text.secondary">Получаем список устройств…</Typography>}
              <SceneForm key={editor === 'new' ? 'new' : editor.id} scene={editor === 'new' ? undefined : editor}
                devices={devices} deviceLabel={deviceLabel} busy={busy} cancel={() => setEditor(undefined)}
                save={(draft: SceneDraft) => editScene(() => saveScene(draft, editor === 'new' ? undefined : editor.id), true)} />
            </>
          )}
          {scenes?.length === 0 && !editor && <Typography color="text.secondary">Сцен пока нет.</Typography>}
          {scenes?.map((scene) => (
            <Paper key={scene.id} component="article" aria-label={scene.name} variant="outlined"
              sx={{ p: 2.5, overflowWrap: 'anywhere' }}>
              <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between"
                alignItems={{ md: 'start' }} spacing={2}>
                <div>
                  <Typography component="h2" variant="h6" fontWeight={650}>{scene.name}</Typography>
                  <Stack component="ul" spacing={0.5} sx={{ my: 1, pl: 2 }}>
                    {scene.actions.map(({ deviceId, value }) => (
                      <Typography component="li" variant="body2" color="text.secondary" key={deviceId}>
                        {deviceLabel(deviceId)} · {powerActionLabels[value]}
                      </Typography>
                    ))}
                  </Stack>
                </div>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                  <Button variant="contained" disabled={busy} onClick={() => void startScene(scene.id)}>Запустить</Button>
                  <Button disabled={busy} onClick={() => setEditor(scene)}>Изменить</Button>
                  <Button color="error" disabled={busy} onClick={() => setToDelete(scene)}>Удалить</Button>
                </Stack>
              </Stack>
              {operation !== 'editing' && operation?.sceneId === scene.id && (
                <Typography role="status" color="text.secondary" sx={{ mt: 1.5 }}>Отправляем команды сцены…</Typography>
              )}
              {result?.sceneId === scene.id && <SceneResults result={result} deviceLabel={deviceLabel} />}
            </Paper>
          ))}
        </Stack>
      </Container>
      <Dialog open={toDelete !== undefined} onClose={() => setToDelete(undefined)} aria-labelledby="delete-scene-title">
        <DialogTitle id="delete-scene-title" sx={{ overflowWrap: 'anywhere' }}>Удалить сцену «{toDelete?.name}»?</DialogTitle>
        <DialogActions>
          <Button autoFocus onClick={() => setToDelete(undefined)}>Отмена</Button>
          <Button color="error" disabled={Boolean(busy) || !toDelete} onClick={() => {
            if (!toDelete) return;
            const { id } = toDelete;
            setToDelete(undefined);
            void editScene(() => deleteScene(id), editor !== 'new' && editor?.id === id);
          }}>Удалить</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function SceneResults({ result, deviceLabel }: { result: SceneRun; deviceLabel: (id: string) => string }) {
  return (
    <Stack component="section" aria-label={`Результат сцены «${result.sceneName}»`} spacing={1.5}
      sx={{ mt: 2, pt: 2, borderTop: '1px solid', borderColor: 'divider' }}>
      <Typography component="h3" fontWeight={650}>Результат запуска</Typography>
      <Stack component="ul" spacing={1} sx={{ pl: 2, mb: 0 }}>
        {result.results.map(({ deviceId, value, outcome }) => (
          <li key={deviceId}>
            <Typography fontWeight={600}>{deviceLabel(deviceId)} · {powerActionLabels[value]}</Typography>
            <Typography variant="body2" color={outcome === 'accepted' || outcome === 'already-reported'
              ? 'text.secondary' : 'warning.light'}>{deviceCommandLabels[outcome]}</Typography>
          </li>
        ))}
      </Stack>
    </Stack>
  );
}
