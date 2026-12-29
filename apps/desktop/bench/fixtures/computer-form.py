"""Two GTK windows editing one clip. Only a real button activation writes the file."""
import sys
from pathlib import Path

import gi

gi.require_version('Gtk', '3.0')
from gi.repository import GLib, Gtk

name, title, output = sys.argv[1:]
GLib.set_prgname(name)
GLib.set_application_name(name)
buffer = Gtk.EntryBuffer()
labels = []


def save(button):
    text = buffer.get_text()
    Path(output).write_text(text, encoding='utf-8')
    for label in labels:
        label.set_text('Saved: ' + text)


def editor(view, x):
    window = Gtk.Window(title=f'{title} — {view}')
    window.set_default_size(360, 200)
    window.move(x, 5)
    box = Gtk.Box(spacing=9, orientation=Gtk.Orientation.VERTICAL)
    box.set_border_width(12)
    window.add(box)
    entry = Gtk.Entry.new_with_buffer(buffer)
    entry.get_accessible().set_name('Clip name')
    button = Gtk.Button(label='Save clip')
    button.connect('clicked', save)
    status = Gtk.Label(label='Waiting')
    labels.append(status)
    for widget in (entry, button, status):
        box.pack_start(widget, False, True, 0)
    window.show_all()
    return window


# The desktop backend picks the active window. Both views expose the same document.
windows = [editor('Editor', 0), editor('Inspector', 400)]
Gtk.main()
