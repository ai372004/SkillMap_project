const button = document.querySelector('.menu-btn');
const menu = document.querySelector('#menu');

button.addEventListener('click', () => {
  const open = menu.classList.toggle('open');
  button.setAttribute('aria-expanded', open);
});
