import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { MoveButtons } from './MoveButtons';

function List({ initial }: { initial: string[] }) {
  const [items, setItems] = useState(initial);
  const move = (index: number, by: number) => {
    const next = [...items];
    next.splice(index + by, 0, ...next.splice(index, 1));
    setItems(next);
  };
  return <ul>{items.map((item, index) => (
    <li key={item}>{item}<MoveButtons index={index} count={items.length} up={`上移${item}`} down={`下移${item}`} onMove={(by) => move(index, by)} /></li>
  ))}</ul>;
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string, detail = 0) => {
  button(name).focus();
  fireEvent.click(button(name), { detail });
};
const order = () => screen.getAllByRole('listitem').map((item) => item.textContent);

it('键盘挪到头，焦点交给同一行的另一个箭头；没到头留在原处', () => {
  render(<List initial={['甲', '乙', '丙']} />);
  press('上移丙');
  expect(order()).toEqual(['甲', '丙', '乙']);
  expect(button('上移丙')).toHaveFocus();
  press('上移丙');
  expect(order()).toEqual(['丙', '甲', '乙']);
  expect(button('上移丙')).toBeDisabled();
  expect(button('下移丙')).toHaveFocus();
});

it('只有两项时一步就到头，照样交接', () => {
  render(<List initial={['甲', '乙']} />);
  press('下移甲');
  expect(order()).toEqual(['乙', '甲']);
  expect(button('上移甲')).toHaveFocus();
});

it('用鼠标挪的不搬焦点', () => {
  render(<List initial={['甲', '乙']} />);
  press('上移乙', 1);
  expect(order()).toEqual(['乙', '甲']);
  expect(button('下移乙')).not.toHaveFocus();
});
