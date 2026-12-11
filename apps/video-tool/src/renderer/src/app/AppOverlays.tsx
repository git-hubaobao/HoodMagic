import { WorkbenchTemplatesView } from '../features/templates/WorkbenchTemplatesView'
import { UserPreferenceSaveNotice } from './UserPreferenceSaveNotice'
import { SettingsSessionBoundary } from '../components/settings/SettingsSessionBoundary'
import { useSettingsNotifications } from '../components/settings/useSettingsNotifications'
import type { AppActions } from './AppActions'
import type { AppRuntimeState } from './AppRuntimeState'
import { type JSX, useId, X } from './AppViewPrimitives'
import {
  ModalSurface,
  NewTaskDialog,
  SettingsView,
} from './AppViewSurfaces'
import { AddChatResultToCanvasDialog } from '../features/canvasTransfer/AddChatResultToCanvasDialog'
import { ChatResultCanvasTransferNotice } from '../features/canvasTransfer/ChatResultCanvasTransferNotice'
import { NotificationCard, NotificationHost } from './NotificationHost'
import { MediaWorkspaceDialog } from '../features/mediaWorkspace/MediaWorkspaceDialog'
import { notificationSourceKey } from './NotificationOwnership'
import { useMemo } from 'react'

export function AppOverlays({
  runtime,
  actions,
}: Readonly<{ runtime: AppRuntimeState; actions: AppActions }>): JSX.Element | null {
  const {
    api,
    activeItem,
    session,
    language,
    newTaskDialogOpen,
    newTaskDialogTriggerRef,
    closeNewTaskDialog,
    chatResultCanvasTransfer,
    openChatResultCanvas,
    promptTemplateRequest,
    setPromptTemplateRequest,
    settingsInitialFocusRef,
    settingsDialogTriggerRef,
    closeSettingsDialog,
    settingsOpen,
    settingsInitialSection,
    taskHistoryTarget,
    settings,
    setSettings,
    notifications,
    dismissNotification,
    bindNotifications,
    captureNotificationOperation,
    workspaceNotificationSource,
    t,
  } = runtime
  const { createWorkspaceTask, saveSettings } = actions
  const settingsDialogTitleId = useId()
  // biome-ignore lint/correctness/useExhaustiveDependencies: Every open/close transition creates a new modal feedback lifetime.
  const settingsNotificationSource = useMemo(
    () => ({ kind: 'modal' as const, instanceId: crypto.randomUUID() }),
    [settingsOpen],
  )
  const settingsNotificationOwner = useMemo(
    () => bindNotifications(settingsNotificationSource),
    [bindNotifications, settingsNotificationSource],
  )
  const settingsNotifications = useSettingsNotifications(settingsNotificationOwner, captureNotificationOperation, settingsOpen)
  const notificationGroups = useMemo(() => {
    const groups = new Map<string, (typeof notifications)[number][]>()
    for (const notification of notifications) {
      const key = notificationSourceKey(notification.source)
      const group = groups.get(key) ?? []
      group.push(notification)
      groups.set(key, group)
    }
    return [...groups.entries()]
  }, [notifications])
  if (!api) return null
  return (
    <>
      <MediaWorkspaceDialog />
      <NewTaskDialog
        {...(activeItem ? { activeItem } : {})}
        folders={session.folders}
        language={language}
        onClose={closeNewTaskDialog}
        onCreate={createWorkspaceTask}
        open={newTaskDialogOpen}
        openerRef={newTaskDialogTriggerRef}
      />

      <AddChatResultToCanvasDialog
        controller={chatResultCanvasTransfer.controller}
        language={language}
        openerRef={chatResultCanvasTransfer.openerRef}
      />
      <ChatResultCanvasTransferNotice controller={chatResultCanvasTransfer.controller} language={language} onOpenCanvas={openChatResultCanvas} />

      {promptTemplateRequest ? (
        <WorkbenchTemplatesView
          api={api}
          language={language}
          mode="picker"
          onClose={() => setPromptTemplateRequest(undefined)}
          openerRef={promptTemplateRequest.openerRef}
          target={promptTemplateRequest.target}
        />
      ) : null}

      {settingsOpen && settings ? <SettingsSessionBoundary language={language} onClose={closeSettingsDialog}>
        {(requestClose) => <ModalSurface
        backdropClassName="settings-modal-backdrop"
        initialFocusRef={settingsInitialFocusRef}
        labelledBy={settingsDialogTitleId}
        onClose={requestClose}
        open
        openerRef={settingsDialogTriggerRef}
        surfaceClassName="settings-modal"
        notificationOwnerId={settingsNotificationSource.instanceId}
      >
        {settings ? (
          <>
            <header className="settings-modal-header">
              <h2 id={settingsDialogTitleId}>{t.apiSettings}</h2>
              <button
                aria-label={t.close}
                className="icon-button modal-close-button"
                onClick={requestClose}
                ref={settingsInitialFocusRef}
                title={t.close}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </header>
            <div className="settings-modal-body">
              <SettingsView
                api={api}
                initialSection={settingsInitialSection}
                taskHistoryTarget={taskHistoryTarget}
                language={language}
                onError={settingsNotifications.showError}
                captureNotificationOperation={settingsNotifications.captureNotificationOperation}
                onObjectStorageSaved={(objectStorage) =>
                  setSettings((current) => (current ? { ...current, objectStorage } : current))
                }
                onSave={saveSettings}
                workspaceItems={session.workspaceItems}
                onLocateSource={async (attemptId) => {
                  await actions.locateGenerationSource(attemptId)
                  requestClose()
                }}
                onToast={settingsNotifications.showToast}
                settings={settings}
              />
            </div>
            <NotificationHost source={settingsNotificationSource}>
              <UserPreferenceSaveNotice
                failed={actions.failedPreferences ?? {}}
                retrying={actions.retryingPreferences}
                language={language}
                dismissedFingerprint={actions.dismissedPreferenceFingerprint}
                onDismiss={actions.dismissPreferenceNotice}
                onRetry={() => actions.retryPreferences({
                  onError: settingsNotifications.showError,
                  onToast: settingsNotifications.showToast,
                })}
              />
              {notifications
                .filter((notification) => notificationSourceKey(notification.source) === notificationSourceKey(settingsNotificationSource))
                .map((notification) => (
                  <NotificationCard key={notification.id} announcementId={notification.id}
                    message={notification.message} error={notification.error} kind={notification.kind} closeLabel={t.close}
                    onDismiss={() => dismissNotification(notification)} />
                ))}
            </NotificationHost>
          </>
        ) : null}
      </ModalSurface>}
      </SettingsSessionBoundary> : null}

      <NotificationHost>
        <UserPreferenceSaveNotice failed={actions.failedPreferences ?? {}} retrying={actions.retryingPreferences} language={language} onRetry={actions.retryPreferences}
          dismissedFingerprint={actions.dismissedPreferenceFingerprint} onDismiss={actions.dismissPreferenceNotice} />
        {notifications.filter((notification) => notification.source.kind === 'app' ||
          (notification.source.kind !== 'modal' &&
            notificationSourceKey(notification.source) === notificationSourceKey(workspaceNotificationSource))).map((notification) => (
          <NotificationCard key={notification.id} announcementId={notification.id} message={notification.message} error={notification.error} kind={notification.kind}
            closeLabel={t.close} onDismiss={() => dismissNotification(notification)} />
        ))}
      </NotificationHost>
      {notificationGroups.filter(([key, group]) => group[0]?.source.kind === 'modal' &&
        key !== notificationSourceKey(settingsNotificationSource)).map(([key, group]) => (
        <NotificationHost
          key={key}
          source={group[0]!.source}
        >
          {group.map((notification) => <NotificationCard
            key={notification.id}
            announcementId={notification.id}
            message={notification.message}
            error={notification.error} kind={notification.kind}
            closeLabel={t.close}
            onDismiss={() => dismissNotification(notification)}
          />)}
        </NotificationHost>
      ))}
    </>
  )
}
