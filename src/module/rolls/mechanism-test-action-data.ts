/**
 * @file The test a scene mechanism asks for (a door's lock, a cogitator's seal), with the
 * usual roll card. On a pass the caller's `onPass` changes the scene; the card says
 * whether the lock gave.
 */
import { t } from '../i18n/t.ts';
import { SimpleSkillData } from './action-data.ts';

/** The modifier bucket a mechanism's difficulty sits in on the card. */
export const MECHANISM_TEST_BUCKET = 'mechanism';

/** The roll of one attempt on one mechanism. */
export class MechanismTestActionData extends SimpleSkillData {
    readonly #onPass: () => Promise<void>;
    readonly #passText: string;

    /**
     * @param onPass  What a pass does (asks the GM to open the door, unseal the terminal).
     * @param passText  The card line on a pass ("The lock gives.").
     */
    constructor(onPass: () => Promise<void>, passText: string) {
        super();
        this.#onPass = onPass;
        this.#passText = passText;
    }

    /** After the test: on a pass, act; either way, say what happened. */
    override async descriptionText(): Promise<void> {
        const title = t('WH40K.Mechanism.EffectTitle');
        if (!this.rollData.success) {
            this.addEffect(title, t('WH40K.Mechanism.Failed'));
            return;
        }
        await this.#onPass();
        this.addEffect(title, this.#passText);
    }
}
