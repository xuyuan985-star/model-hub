/* 24 × 24 的灵搭线性图标。图形不承担无障碍名称，名称由按钮提供。 */
(function (w, d) {
  'use strict';
  var shapes = {
    rank:'M4 20V10h5v10M9 20V4h6v16M15 20v-7h5v7M2 20h20',
    currency:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M15 8.5h-4.5a1.75 1.75 0 0 0 0 3.5h3a1.75 1.75 0 0 1 0 3.5H9M12 6.5v2m0 7v2',
    ratio:'M6 18 18 6M9 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M19 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    bell:'M6 10a6 6 0 0 1 12 0v4l2 3H4l2-3ZM10 20a2.5 2.5 0 0 0 4 0M12 2v2',
    chat:'M8 18H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5l-5 3z M12 7q.6 3.4 4 4-3.4.6-4 4-.6-3.4-4-4 3.4-.6 4-4Z',
    game:'M7 5h10c2 0 3 2 3.5 4l1.3 7c.5 3-2.5 4.3-4.2 2.4L15 15.5H9l-2.6 2.9C4.7 20.3 1.7 19 2.2 16l1.3-7C4 7 5 5 7 5ZM6 10.5h4m-2-2v4m6-1h.2m2.6-2h.2',
    news:'M18 20H5a2 2 0 0 1-2-2V4h14v14a2 2 0 0 0 4 0V8h-4M7 8h6M7 12h6M7 16h3',
    mine:'M16.5 7.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM4 21a8 6 0 0 1 16 0Z',
    pc:'M4 4h16a1.5 1.5 0 0 1 1.5 1.5v10A1.5 1.5 0 0 1 20 17H4a1.5 1.5 0 0 1-1.5-1.5v-10A1.5 1.5 0 0 1 4 4ZM12 17v4m-4 0h8',
    phone:'M7 2.5h10a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5ZM10.5 18h3',
    voice:'M3 10v4m4.5-8v12M12 3v18m4.5-15v12m4.5-8v4',
    pet:'M4 11 3 4q4 .5 6 3a13 13 0 0 1 6 0q2-2.5 6-3l-1 7q1 2 .6 4.5C19 23 5 23 3.4 15.5Q3 13 4 11Zm4 1v1m8-1v1m-6 3q2 2 4 0',
    linux:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 9l3 3-3 3m6 0h4',
    plugin:'M3 4h7v7H3zM3 15h7v6H3zM14 15h7v6h-7zM17.5 3v8m-4-4h8',
    key:'M15 2a7 7 0 1 1-1.8 13.7L10 19H7v3H2v-5l6.3-6.2A7 7 0 0 1 15 2Zm2 5v1',
    settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
    approve:'M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5zM8.5 11.5l2.5 2.5 4.5-5',
    photo:'M5 3.5h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 6M9 8h.1',
    video:'M3 5h13v14H3zM16 10l5-3v10l-5-3',
    copy:'M8 8h12v13H8zM4 16V3h12',
    retry:'M4 5v5h5M4.5 9a8 8 0 1 1 1 8',
    speak:'M3 9h4l5-5v16l-5-5H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
    arrow:'M9 6l6 6-6 6',
    down:'M6 9l6 6 6-6',
    edit:'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
    list:'M4 6h.2M4 12h.2M4 18h.2M9 6h11M9 12h11M9 18h11',
    translate:'M2 6h12m-6-3v3m3 0c0 5-4 9-8 11M5 9c1 3 3 5 6 6m1 6 5-12 5 12m-8-4h6',
    box:'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3ZM4 7.5l8 4.5 8-4.5M12 12v9',
    theme:'M12 3a9 9 0 1 0 9 9c0-1.5-1-2.5-2.5-2.5H17a2 2 0 0 1-2-2c0-.6.2-1 .5-1.4A2.5 2.5 0 0 0 13 3.4 9.2 9.2 0 0 0 12 3ZM7.5 12h.01M9.5 8h.01M13 15h.01',
    cpu:'M7 7h10v10H7zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
    folder:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
    plus:'M12 5v14M5 12h14'
  };
  function icon(id) {
    return '<svg class="ld-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+shapes[id]+'"/></svg>';
  }
  w.LingdaIcon = icon;
  d.querySelectorAll('#tabs button').forEach(function (b) {
    b.querySelector('b').innerHTML = icon(b.dataset.tab);
  });
})(window, document);
