interface ToastProps {
  message: string;
  visible: boolean;
}

export function Toast({ message, visible }: ToastProps) {
  return (
    <div id="cx-toast" class={visible ? 'cx-show' : ''}>
      {message}
    </div>
  );
}
