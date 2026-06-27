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
  groupId: '',
  remark: '',
};

function NewConnectionModal({ open, editing, initialValues, onClose }: NewConnectionModalProps) {
  const { addConnection, editConnection, groups, loadConnections } = useConnectionStore();
  const [form, setForm] = useState<ConnectionSaveDTO>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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

  useEffect(() => {
    if (open && groups.length === 0) {
      loadConnections();
    }
  }, [groups.length, loadConnections, open]);

  useEffect(() => {
    const fallbackGroupId = groups[0]?.groupId ?? '';
    if (editing) {
      setForm({
        connectionId: editing.connectionId,
        connectionName: editing.connectionName,
        host: editing.host,
        port: editing.port,
        username: editing.username,
        authType: editing.authType,
        password: '',
        groupId: editing.groupId ?? fallbackGroupId,
        remark: editing.remark || '',
      });
    } else {
      setForm({ ...DEFAULT_FORM, groupId: fallbackGroupId, ...initialValues });
    }
    setError('');
    setShowPassword(false);
    setKeyFileName('');
  }, [editing, groups, initialValues, open]);

  const updateField = <K extends keyof ConnectionSaveDTO>(key: K, value: ConnectionSaveDTO[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!form.connectionName.trim()) return setError('请填写连接名称');
    if (!form.host.trim()) return setError('请填写主机地址');
    if (!form.username.trim()) return setError('请填写用户名');
    if (form.authType === 1 && !form.password) return setError('请填写密码');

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
          <div className={styles.modalHead}>
            <div className={styles.titleWrap}>
              <Dialog.Title className={styles.title}>
                {editing ? '编辑连接' : '新建连接'}
              </Dialog.Title>
            </div>
            <Dialog.Close className={styles.closeBtn} title="关闭">
              <svg viewBox="0 0 24 24">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </Dialog.Close>
          </div>

          <div className={styles.modalBody}>
            <form className={styles.form} onSubmit={handleSubmit}>
              {/* 名称 */}
              <div className={styles.field}>
                <label className={styles.label}>
                  名称 <span className={styles.required}>*</span>
                </label>
                <input
                  className={styles.input}
                  type="text"
                  placeholder="给这个连接起个名字"
                  value={form.connectionName}
                  onChange={(e) => updateField('connectionName', e.target.value)}
                />
              </div>

              {/* 主机 / 端口 */}
              <div className={styles.row2}>
                <div className={styles.field}>
                  <label className={styles.label}>
                    主机 <span className={styles.required}>*</span>
                  </label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <circle cx="12" cy="12" r="9" />
                      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="text"
                      placeholder="IP 或域名"
                      value={form.host}
                      onChange={(e) => updateField('host', e.target.value)}
                    />
                  </div>
                </div>
                <div className={styles.field} style={{ maxWidth: 120 }}>
                  <label className={styles.label}>
                    端口 <span className={styles.required}>*</span>
                  </label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <rect x="4" y="5" width="16" height="11" rx="2" />
                      <path d="M9 20h6M12 16v4" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type="number"
                      min={1}
                      max={65535}
                      value={form.port}
                      onChange={(e) => updateField('port', Number(e.target.value))}
                    />
                  </div>
                </div>
              </div>

              {/* 用户名 */}
              <div className={styles.field}>
                <label className={styles.label}>
                  用户名 <span className={styles.required}>*</span>
                </label>
                <div className={styles.inputWrap}>
                  <svg className={styles.inputIcon} viewBox="0 0 24 24">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
                  </svg>
                  <input
                    className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                    type="text"
                    placeholder="登录用户名"
                    value={form.username}
                    onChange={(e) => updateField('username', e.target.value)}
                  />
                </div>
              </div>

              {/* 认证方式 */}
              <div className={styles.field}>
                <label className={styles.label}>认证方式</label>
                <div className={styles.segGroup}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${form.authType === 1 ? styles.segActive : ''}`}
                    onClick={() => updateField('authType', 1 as AuthType)}
                  >
                    <svg viewBox="0 0 24 24">
                      <rect x="5" y="11" width="14" height="9" rx="2" />
                      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                    </svg>
                    密码
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${form.authType === 2 ? styles.segActive : ''}`}
                    onClick={() => updateField('authType', 2 as AuthType)}
                  >
                    <svg viewBox="0 0 24 24">
                      <circle cx="8" cy="15" r="4" />
                      <path d="m11 12 8-8M16 7l3 3M19 4l1.5 1.5" />
                    </svg>
                    密钥
                  </button>
                </div>
              </div>

              {/* 分组 */}
              <div className={styles.field}>
                <label className={styles.label}>分组</label>
                <select
                  className={`${styles.input} ${styles.select}`}
                  value={form.groupId ?? ''}
                  onChange={(e) => updateField('groupId', e.target.value)}
                >
                  <option value="">未分组</option>
                  {groups.map((group) => (
                    <option key={group.groupId} value={group.groupId}>
                      {group.groupName}
                    </option>
                  ))}
                </select>
              </div>

              {/* 密码 / 私钥 */}
              {form.authType === 1 ? (
                <div className={styles.field}>
                  <label className={styles.label}>密码</label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} viewBox="0 0 24 24">
                      <rect x="5" y="11" width="14" height="9" rx="2" />
                      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                    </svg>
                    <input
                      className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                      type={showPassword ? 'text' : 'password'}
                      placeholder="留空则使用已保存的凭据"
                      value={form.password ?? ''}
                      onChange={(e) => updateField('password', e.target.value)}
                    />
                    <button
                      type="button"
                      className={styles.eyeBtn}
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    >
                      <svg viewBox="0 0 24 24">
                        {showPassword ? (
                          <>
                            <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
                            <circle cx="12" cy="12" r="3" />
                          </>
                        ) : (
                          <>
                            <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
                            <line x1="2" y1="2" x2="22" y2="22" />
                          </>
                        )}
                      </svg>
                    </button>
                  </div>
                </div>
              ) : (
                <div className={styles.authRow}>
                  <div className={styles.field}>
                    <label className={styles.label}>
                      私钥文件 <span className={styles.required}>*</span>
                    </label>
                    <div className={styles.inputWrap}>
                      <svg className={styles.inputIcon} viewBox="0 0 24 24">
                        <circle cx="8" cy="15" r="4" />
                        <path d="m11 12 8-8M16 7l3 3M19 4l1.5 1.5" />
                      </svg>
                      <input
                        className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                        type="text"
                        placeholder="选择本地私钥文件"
                        value={keyFileName}
                        readOnly
                      />
                      <button type="button" className={styles.fileBtn} onClick={handlePickKeyFile}>
                        <svg viewBox="0 0 24 24">
                          <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
                        </svg>
                        选择
                      </button>
                    </div>
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>
                      密钥口令<span className={styles.labelOpt}>（可选）</span>
                    </label>
                    <div className={styles.inputWrap}>
                      <svg className={styles.inputIcon} viewBox="0 0 24 24">
                        <rect x="5" y="11" width="14" height="9" rx="2" />
                        <path d="M8 11V8a4 4 0 0 1 8 0v3" />
                      </svg>
                      <input
                        className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                        type="password"
                        placeholder="私钥未加密则留空"
                      />
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pem,.key,.pub,.txt,.ppk,*"
                    className={styles.hiddenFileInput}
                    tabIndex={-1}
                  />
                </div>
              )}

              {/* 远程初始路径 */}
              <div className={styles.field}>
                <label className={styles.label}>
                  远程初始路径<span className={styles.labelOpt}>（可选）</span>
                </label>
                <div className={styles.inputWrap}>
                  <svg className={styles.inputIcon} viewBox="0 0 24 24">
                    <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17z" />
                  </svg>
                  <input
                    className={`${styles.input} ${styles.inputWithIcon} ${styles.mono}`}
                    type="text"
                    placeholder="连接后默认打开的目录"
                  />
                </div>
              </div>

              {error && <div className={styles.errorMsg}>{error}</div>}
            </form>
          </div>

          <div className={styles.modalFoot}>
            <span className={styles.footInfo}>填写服务器信息以建立连接</span>
            <div className={styles.footActions}>
              <button type="button" className={styles.btnTest} onClick={() => {}}>
                测试连接
              </button>
              <button type="button" className={styles.btnGhost} onClick={onClose}>
                取消
              </button>
              <button
                type="submit"
                className={styles.btnPrimary}
                disabled={submitting}
                onClick={handleSubmit}
              >
                <svg viewBox="0 0 24 24">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                {submitting ? '连接中…' : '保存并连接'}
              </button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default NewConnectionModal;
