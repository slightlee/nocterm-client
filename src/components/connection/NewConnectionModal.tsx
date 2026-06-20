import { useState, useEffect, type FormEvent } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useConnectionStore } from './connection-store';
import { useFilePicker } from '../../shared/hooks/useFilePicker';
import type { ServerConnection, ConnectionSaveDTO, AuthType } from './connection-types';
import styles from './NewConnectionModal.module.css';

interface NewConnectionModalProps {
  open: boolean;
  editing: ServerConnection | null;
  /** 新建时的预填值（Quick Connect 场景） */
  initialValues?: Partial<ConnectionSaveDTO>;
  onClose: () => void;
}

const DEFAULT_FORM: ConnectionSaveDTO = {
  connectionName: '',
  host: '',
  port: 22,
  username: 'root',
  authType: 1,
  password: '',
  groupName: 'Default',
  remark: '',
};

function NewConnectionModal({ open, editing, initialValues, onClose }: NewConnectionModalProps) {
  const { addConnection, editConnection } = useConnectionStore();
  const [form, setForm] = useState<ConnectionSaveDTO>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const { pickFile, fileInputRef } = useFilePicker({
    filters: [{ name: 'SSH Keys', extensions: ['pem', 'key', 'pub', 'txt', 'ppk'] }],
  });
  const [keyFileName, setKeyFileName] = useState('');

  /** 选择私钥文件并填入 form */
  const handlePickKeyFile = async () => {
    const result = await pickFile();
    if (result) {
      updateField('privateKey', result.content);
      setKeyFileName(result.path);
    }
  };

  /** 清除已选密钥 */
  const handleClearKey = () => {
    updateField('privateKey', '');
    setKeyFileName('');
  };

  useEffect(() => {
    if (editing) {
      setForm({
        connectionId: editing.connectionId,
        connectionName: editing.connectionName,
        host: editing.host,
        port: editing.port,
        username: editing.username,
        authType: editing.authType,
        password: '',
        groupName: editing.groupName || 'Default',
        remark: editing.remark || '',
      });
    } else {
      setForm({ ...DEFAULT_FORM, ...initialValues });
    }
    setError('');
  }, [editing, initialValues, open]);

  const updateField = <K extends keyof ConnectionSaveDTO>(key: K, value: ConnectionSaveDTO[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!form.connectionName.trim()) return setError('Connection name is required');
    if (!form.host.trim()) return setError('Host is required');
    if (!form.username.trim()) return setError('Username is required');
    if (form.authType === 1 && !form.password) return setError('Password is required');

    setSubmitting(true);
    try {
      if (editing) {
        await editConnection(form);
      } else {
        await addConnection(form);
      }
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.modal}>
          <Dialog.Title className={styles.title}>
            {editing ? 'Edit Connection' : 'New Connection'}
          </Dialog.Title>
          <Dialog.Close className={styles.closeBtn} title="Close">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </Dialog.Close>

          <form className={styles.form} onSubmit={handleSubmit}>
            <div className={styles.field}>
              <label className={styles.label}>
                Name <span className={styles.required}>*</span>
              </label>
              <input
                className={styles.input}
                type="text"
                placeholder="My Server"
                value={form.connectionName}
                onChange={(e) => updateField('connectionName', e.target.value)}
              />
            </div>

            <div className={styles.row}>
              <div className={styles.field}>
                <label className={styles.label}>
                  Host <span className={styles.required}>*</span>
                </label>
                <input
                  className={styles.input}
                  type="text"
                  placeholder="192.168.1.100"
                  value={form.host}
                  onChange={(e) => updateField('host', e.target.value)}
                />
              </div>
              <div className={styles.field} style={{ maxWidth: 100 }}>
                <label className={styles.label}>Port</label>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) => updateField('port', Number(e.target.value))}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label}>
                Username <span className={styles.required}>*</span>
              </label>
              <input
                className={styles.input}
                type="text"
                placeholder="root"
                value={form.username}
                onChange={(e) => updateField('username', e.target.value)}
              />
            </div>

            <div className={styles.row}>
              <div className={styles.field}>
                <label className={styles.label}>Auth Type</label>
                <select
                  className={styles.select}
                  value={form.authType}
                  onChange={(e) => updateField('authType', Number(e.target.value) as AuthType)}
                >
                  <option value={1}>Password</option>
                  <option value={2}>Private Key</option>
                </select>
              </div>
              <div className={styles.field}>
                <label className={styles.label}>
                  {form.authType === 1 ? 'Password' : 'Private Key'}{' '}
                  <span className={styles.required}>*</span>
                </label>
                {form.authType === 1 ? (
                  <input
                    className={styles.input}
                    type="password"
                    placeholder="••••••"
                    value={form.password ?? ''}
                    onChange={(e) => updateField('password', e.target.value)}
                  />
                ) : (
                  <>
                    <div className={styles.keyPickerRow}>
                      <button
                        type="button"
                        className={styles.pickFileBtn}
                        onClick={handlePickKeyFile}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="14"
                          height="14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                        </svg>
                        Choose file…
                      </button>
                      {keyFileName && (
                        <span className={styles.keyFileName}>
                          {keyFileName}
                          <button
                            type="button"
                            className={styles.keyClearBtn}
                            onClick={handleClearKey}
                            title="Clear"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                    {/* 浏览器环境回退：隐藏 <input type="file"> */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pem,.key,.pub,.txt,.ppk,*"
                      className={styles.hiddenFileInput}
                      tabIndex={-1}
                    />
                  </>
                )}
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Group</label>
              <input
                className={styles.input}
                type="text"
                placeholder="Default"
                value={form.groupName}
                onChange={(e) => updateField('groupName', e.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label}>Remark</label>
              <textarea
                className={styles.textarea}
                placeholder="Optional notes…"
                value={form.remark}
                onChange={(e) => updateField('remark', e.target.value)}
              />
            </div>

            {error && <div className={styles.errorMsg}>{error}</div>}

            <div className={styles.footer}>
              <button type="button" className={styles.cancelBtn} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className={styles.submitBtn} disabled={submitting}>
                {submitting ? 'Saving…' : editing ? 'Save' : 'Create'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default NewConnectionModal;
