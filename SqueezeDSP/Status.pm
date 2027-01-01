package Plugins::SqueezeDSP::Status;
# What the settings page's Signal tab shows: the playing track, and what our stream of it goes through.
# It comes from the command that LMS built for the stream, so it is what actually runs.
use strict;
use List::Util qw(min);
use Scalar::Util qw(refaddr weaken);

use Slim::Control::Request;
use Slim::Player::Client;

# By player id, the last streams of ours: { song, source, resampler, output }. LMS streams the next track while one still
# plays, so there can be two
my %streams;

# Called as one of our streams starts
sub streamStart {
    my ($transcoder, $command) = @_;
    my $id     = $transcoder->{clientid};
    my $client = Slim::Player::Client::getClient($id) or return;
    my $song   = $client->streamingSong() or return;

    my $stream = _describe($transcoder, $command);
    $stream->{source}->{bits} = $song->currentTrack()->samplesize();
    $stream->{song} = $song;
    weaken($stream->{song});

    my @others = grep { $_->{song} && refaddr($_->{song}) != refaddr($song) } @{ $streams{$id} || [] };
    $streams{$id} = [ $stream, @others ? $others[0] : () ];
    return;
}

# The same choice of rate as outputRate in foxLyrionDSP, and MP3SampleRate in foxAudioLib
sub _describe {
    my ($transcoder, $command) = @_;
    # a file's name comes before the engine's own options, so take the last match
    my ($format) = $command =~ /.*\s--formatout=(\w+)/s;
    my ($bits)   = $command =~ /.*\s--bitsout=(\d+)/s;
    my ($max)    = $command =~ /.*\s--maxSampleRate=(\d+)/s;
    my ($codec)  = ($transcoder->{profile} // '') =~ /^(?:SqueezeDSP:)?(\w+)-/;

    # what the engine reads: the source's rate, unless the decoder changes it
    my $source = $transcoder->{sampleRate};
    my $in     = $source;
    if ($transcoder->{command} =~ /\s-ar\s+(\d+)\s/) {
        $in = $1;
    } elsif ($transcoder->{command} =~ /\[faad\]/ && $source <= 24000) {
        $in = $source * 2;
    }

    my ($rate, $output);
    if ($format eq 'MP3') {
        $rate   = $in % 11025 == 0 || ($max && $max < 48000) ? 44100 : 48000;
        $output = { format => 'MP3', kbps => 320, rate => $rate };
    } else {
        $rate   = min($in, $format eq 'FLC' ? 384000 : (), $max || ());
        $output = { format => $format eq 'FLC' ? 'FLAC' : $format, bits => $bits + 0, rate => $rate + 0 };
    }

    return {
        source => { type => $codec, rate => $source + 0 },
        output => $output,
        dsp    => { channels => ($transcoder->{channels} || 2) + 0 },
        resampler => $rate == $in ? undef : { tool => 'rate', from => $in + 0, target => $rate + 0 },
    };
}

# The open page asks for this every two seconds
sub statusQuery {
    my $request = shift;
    my $client  = $request->client() or return $request->setStatusBadParams();

    # LMS's own status has the titles as each online service gives them
    my $lms   = Slim::Control::Request::executeRequest($client, [ 'status', '-', 1, 'tags:a' ])->getResults() || {};
    my $track = ($lms->{playlist_loop} || [])->[0] || {};
    my $now   = { mode => $lms->{mode} // 'stop', title => $track->{title}, artist => $track->{artist} };
    $now->{replay_gain} = $lms->{replay_gain} if defined $lms->{replay_gain};

    my $pipeline = {};
    my $master   = $client->master();
    my $song     = $master->playingSong();
    if ($song && $now->{mode} ne 'stop') {
        my ($stream) = grep { $_->{song} && refaddr($_->{song}) == refaddr($song) } @{ $streams{ $master->id() } || [] };
        if ($stream) {
            @$now{ keys %{ $stream->{source} } } = values %{ $stream->{source} };
            $pipeline = { map { $_ => $stream->{$_} } qw(resampler dsp output) };
        }
    }

    $request->addResult('status', { now => $now, pipeline => $pipeline });
    $request->setStatusDone();
}

1;
