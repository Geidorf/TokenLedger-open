export type ConfirmationTone = 'primary' | 'danger';

export interface ConfirmationRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmationTone;
  /** 同样是「确认」、但做法不同的第二个选择；选它时先调 `onSelect`，再按确认处理。 */
  alternative?: { label: string; onSelect: () => void };
}

export type RequestConfirmation = (request: ConfirmationRequest) => Promise<boolean>;
