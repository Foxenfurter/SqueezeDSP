package Plugins::SqueezeDSP::Gapless;
# LMS runs one engine per track, and an engine cannot see what comes before or after it. This writes
# a small file per player, gapless_<id> in the engine's temp folder, to tell it (see gapless.go):
#   continues=1    this track plays straight after the last one; not a seek or a skip
#   prev=<url>     the last track's URL, as its engine was given it in --trackURL
#   this=, next=   rate:channels of this track and the next, 0 for not known
#   follows=1      a track follows this one
# It is written as each of our streams starts. follows and next are updated when the playlist
# changes, as the engine reads the file again at the end of its input. That is a few seconds before
# the track stops playing, so a change in those last seconds comes too late for that one join.
use strict;
use File::Spec::Functions qw(catfile);

use Slim::Control::Request;
use Slim::Player::Client;
use Slim::Player::Playlist;
use Slim::Player::Song;

my @fields = qw(continues prev this follows next);

sub init {
    Slim::Control::Request::subscribe(\&_playlistChanged, [['playlist']]);
}

sub shutdown {
    Slim::Control::Request::unsubscribe(\&_playlistChanged);
}

# The engine makes the same changes to the id. LMS gives it an id with . and : as -
sub _path {
    my $id = lc shift;
    $id =~ tr/.:-/_/;
    return catfile($Plugins::SqueezeDSP::Plugin::pluginTempDataDir, "gapless_$id");
}

# Called as one of our streams starts
sub streamStart {
    my ($transcoder) = @_;
    my $id = $transcoder->{clientid};

    # if anything below fails there is no note, which the engine can do without; an old one would mislead it
    unlink _path($id);

    my $client     = Slim::Player::Client::getClient($id) or return;
    my $controller = $client->controller() or return;

    # The newest song is first. The last one is still there while it plays, but not after a skip
    my ($song, $last) = @{ $controller->songqueue() };
    return unless $song;

    my %note = (continues => 0, prev => '', this => _format($song->currentTrack()));
    if ($last && !$song->seekdata() && !$transcoder->{start}) {
        my $status = $last->status();
        if ($status == Slim::Player::Song::STATUS_STREAMING() || $status == Slim::Player::Song::STATUS_PLAYING()) {
            $note{continues} = 1;
            $note{prev}      = $last->streamUrl();
        }
    }
    @note{qw(follows next)} = _following($client, $song);
    _write($id, \%note);
    return;
}

sub _playlistChanged {
    my $request = shift;
    my $client  = $request->client() or return;
    my $song    = $client->controller()->streamingSong() or return;

    for my $player ($client->controller()->allPlayers()) {
        my $note = _read($player->id()) or next;
        my ($follows, $next) = _following($client, $song);
        next if $follows eq ($note->{follows} // '') && $next eq ($note->{next} // '');
        @$note{qw(follows next)} = ($follows, $next);
        _write($player->id(), $note);
    }
}

# Whether a track follows this song, and its format. LMS's own nextsong() is no use here, as it can
# reshuffle the playlist.
sub _following {
    my ($client, $song) = @_;
    my $count  = Slim::Player::Playlist::count($client) or return (0, '');
    my $repeat = Slim::Player::Playlist::repeat($client) || 0;

    my $next = $repeat == 1 ? $song->index() : $song->index() + 1;
    if ($next >= $count) {
        return (0, '') unless $repeat;
        # it may be reshuffled first, so the next track is not known yet
        return (1, '') if Slim::Player::Playlist::shuffle($client);
        $next = 0;
    }
    # older versions of LMS call it song
    my $get = Slim::Player::Playlist->can('track') || Slim::Player::Playlist->can('song');
    return (1, _format($get->($client, $next)));
}

sub _format {
    my $track = shift;
    return '' unless ref $track;
    return join(':', map { ($_ // '') =~ /^(\d+)$/ ? $1 : 0 } scalar $track->samplerate(), scalar $track->channels());
}

# Written to another file and renamed, so that the engine never reads half a note
sub _write {
    my ($id, $note) = @_;
    my $path = _path($id);
    my $text = '';
    for my $field (@fields) {
        my $value = $note->{$field} // '';
        $value =~ s/[\r\n]//g;
        utf8::encode($value) if utf8::is_utf8($value);
        $text .= "$field=$value\n";
    }
    open(my $fh, '>:raw', "$path.tmp") or die "can't write $path.tmp: $!";
    print $fh $text;
    close($fh) or die "can't write $path.tmp: $!";
    rename("$path.tmp", $path) or die "can't rename $path.tmp: $!";
}

sub _read {
    my $path = _path(shift);
    open(my $fh, '<:raw', $path) or return;
    my %note;
    while (my $line = <$fh>) {
        chomp $line;
        my ($field, $value) = split(/=/, $line, 2);
        $note{$field} = $value;
    }
    close($fh);
    return \%note;
}

1;
