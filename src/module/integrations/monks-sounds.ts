/**
 * @file Monk's Sound Enhancements: the Actor Sound button.
 *
 * The module adds its button to sheets of the actor types `character`, `npc`,
 * `creature` and `minion`. Types here carry their line (`dh2-npc`), so no sheet had one.
 */

import { isCharacterActorType, isNpcActorType } from '../documents/actor-types.ts';
import { t } from '../i18n/t.ts';
import { hooksOn } from '../utils/hooks-on.ts';
import { moduleSetting } from '../utils/module-setting.ts';

const SOUNDS_ID = 'monks-sound-enhancements';
/** The class the module gives its button, which it and we look for so a sheet has only one. */
const BUTTON_CLASS = 'mse-actor-sound';

/** The sheet surface the button needs. */
interface SoundSheet {
    readonly isEditable: boolean;
    readonly document: { readonly type: string };
    readonly window: { readonly header?: HTMLElement | undefined; readonly close?: HTMLElement | undefined };
}

/** The module's sound picker, called on a sheet. */
type ShowDialog = (this: SoundSheet, kind: 'actor', event: Event) => void;

/** Whether the module's setting offers actor sounds on a sheet of this type. */
export function offersActorSound(choice: string, type: string): boolean {
    if (choice === 'none') return false;
    return isNpcActorType(type) || (choice === 'everyone' && isCharacterActorType(type));
}

/** Add the button to a sheet that should have one and does not. */
export function addSoundButton(sheet: SoundSheet, choice: string, showDialog: ShowDialog): void {
    const { header, close } = sheet.window;
    if (!sheet.isEditable || header === undefined || close === undefined || !offersActorSound(choice, sheet.document.type)) return;
    if (header.querySelector(`.${BUTTON_CLASS}`) !== null) return;
    const label = t('WH40K.MonksModules.ActorSound');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `header-control fa-solid fa-volume-up icon ${BUTTON_CLASS}`;
    button.dataset['tooltip'] = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', (event) => showDialog.call(sheet, 'actor', event));
    close.before(button);
}

/** Offer the button on this system's sheets when the module is active. */
export async function registerMonksSounds(): Promise<void> {
    if (game.modules.get(SOUNDS_ID)?.active !== true) return;
    const url = foundry.utils.getRoute(`modules/${SOUNDS_ID}/apps/actor-sounds.js`);
    const { ActorSounds } = (await import(url)) as { ActorSounds: { showDialog: ShowDialog } };
    hooksOn('renderActorSheetV2', (sheet: SoundSheet) => {
        addSoundButton(sheet, moduleSetting(SOUNDS_ID, 'actor-sounds'), ActorSounds.showDialog);
    });
}
