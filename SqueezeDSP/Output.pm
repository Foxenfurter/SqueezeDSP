package Plugins::SqueezeDSP::Output;
# What the engine sends each player: the format, bit depth and sample rate chosen on the settings page's
# Output tab. They are kept in the player's settings file beside Client, as they say what the player is, not how it
# sounds, and so that a preset does not carry one player's output to another:
#   "Environment": { "OutputFormat": "auto", "BitDepth": 24, "RateMode": "match", "SampleRate": 0 }
#   OutputFormat   auto, FLAC, WAV or MP3. auto is the first of FLAC, WAV and MP3 that the player takes
#   BitDepth       16 or 24, not used for MP3
#   RateMode       match: the track's own rate, or less if the player or format cannot take it
#                  highest: the highest multiple of the track's 44.1 or 48 kHz that they take
#                  fixed: SampleRate for every track
# The rules name the format, and Configuration picks among them. The depth and rate are put into the command as each
# stream starts, so a change to them does not rewrite the conf.
use strict;
use List::Util qw(min);

use Slim::Player::Client;
use Slim::Player::CapabilitiesHelper;

# The highest rates of each format, as in outputRate in foxLyrionDSP
my %maxRate = ( flc => 384000, wav => 768000, pcm => 384000, mp3 => 48000 );

# LMS has no code for a higher rate. WAV can go higher, as its header has the rate
use constant MAX_ANNOUNCED_RATE => 384000;

my @rates = (44100, 48000, 88200, 96000, 176400, 192000, 352800, 384000, 705600, 768000);

# By id of the player whose settings made the stream: { url, bits, rate } of its last WAV or PCM stream
my %announce;

# The player's choices, with the default for any that is missing or unknown
sub settings {
    my $client = shift;
    my $file   = Plugins::SqueezeDSP::Utils::LoadJSONFile( Plugins::SqueezeDSP::Utils::getPrefFile($client) ) || {};
    my $env    = ref $file->{Environment} eq 'HASH' ? $file->{Environment} : {};
    my ($format) = grep { $_ eq uc( $env->{OutputFormat} // '' ) } qw(FLAC WAV MP3);
    my $rate     = $env->{SampleRate} // '';
    $rate = ( grep { $_ eq $rate } @rates ) ? $rate + 0 : 0;
    my $mode = ( grep { $_ eq ( $env->{RateMode} // '' ) } qw(highest fixed) )[0] || 'match';
    return {
        format => $format || 'auto',
        bits   => ( $env->{BitDepth} // '' ) eq '16' ? 16 : 24,
        mode   => $mode eq 'fixed' && !$rate ? 'match' : $mode,
        rate   => $rate,
    };
}

# The formats we have rules for that this player takes, best first. PCM is for players that take it but not WAV
sub playerFormats {
    my $client  = shift;
    my @formats = grep { $client->contentTypeSupported($_) } qw(flc wav);
    @formats = grep { $_ ne 'flc' } @formats if $client->model() eq 'softsqueeze';
    push @formats, 'pcm' if !grep( { $_ eq 'wav' } @formats ) && $client->contentTypeSupported('pcm');
    return ( @formats, 'mp3' );
}

# The same for all the players that play this one's stream
sub groupFormats {
    my $client = shift;
    my %takes  = map { $_ => 1 } Slim::Player::CapabilitiesHelper::supportedFormats($client);
    my @all    = grep { $takes{$_} } qw(flc wav pcm mp3);
    @all = grep { $_ ne 'flc' } @all if grep { $_->model() eq 'softsqueeze' } $client->syncGroupActiveMembers();
    return grep { $_ ne 'pcm' || !$takes{wav} } @all;
}

# The formats to try for this player's streams, in order. Raw PCM is used only if the user asked for WAV: it has no
# header, so a player that LMS describes wrongly would play noise
sub preference {
    my $client = shift;
    my $chosen = settings($client)->{format};
    my @first  = $chosen eq 'FLAC' ? ('flc') : $chosen eq 'WAV' ? qw(wav pcm) : $chosen eq 'MP3' ? ('mp3') : ();
    my %seen;
    return grep { !$seen{$_}++ } @first, qw(flc wav mp3);
}

# The highest rate that every player in the group takes, or 0 if one does not say
sub playerRate {
    my $client = shift;
    my @max    = map { $_->maxSupportedSamplerate() || 0 } $client->syncGroupActiveMembers();
    return @max ? min(@max) : 0;
}

# LMS is not told a player's bit depth. These models are known to be 16 bit
sub playerBits {
    my $client = shift;
    return ( grep { $_->model() =~ /^(?:squeezebox|slimp3)$/ } $client->syncGroupActiveMembers() ) ? 16 : 24;
}

# What the Output tab can offer
sub capabilities {
    my $client = shift;
    my $max    = playerRate($client);
    my @formats = groupFormats($client);
    my ($auto)  = grep { my $f = $_; grep { $_ eq $f } @formats } qw(flc wav mp3);
    return {
        formats => join( ',', @formats ),
        auto    => $auto // '',
        bits    => playerBits($client),
        rate    => $max,
        map { ( "max_$_" => $max ? min( $max, $maxRate{$_} ) : $maxRate{$_} ) } keys %maxRate,
    };
}

# The same choice of rate as outputRate in foxLyrionDSP, and MP3SampleRate in foxAudioLib
sub outputRate {
    my ( $in, $max, $format, $mode ) = @_;
    $mode ||= 'match';
    return outputRate( $max, 0, $format ) if $mode eq 'fixed' && $max;
    my $family = $in % 11025 == 0 ? 44100 : 48000;
    return $max && $max < 48000 ? 44100 : $family if $format eq 'MP3';
    my $limit = $format eq 'FLC' ? 384000 : 768000;
    $limit = $max if $max && $max < $limit;
    return $in    if $in <= $limit && !( $mode eq 'highest' && $max );
    return $limit if $family > $limit;
    my $rate = $family;
    $rate *= 2 while $rate * 2 <= $limit;
    return $rate;
}

# The rate that the engine reads: the source's, unless the decoder ahead of it changes it
sub decodedRate {
    my $transcoder = shift;
    my $rate = $transcoder->{sampleRate};
    return $1 if $transcoder->{command} =~ /\s-ar\s+(\d+)\s/;
    return $rate * 2 if $transcoder->{command} =~ /\[faad\]/ && $rate <= 24000;
    return $rate;
}

# Called as one of our streams starts. Returns the command with the player's depth and rate
sub streamStart {
    my ( $transcoder, $command ) = @_;
    my $id = $transcoder->{clientid};
    delete $announce{$id};
    my $client = Slim::Player::Client::getClient($id) or return;

    my $format = $transcoder->{streamformat} // '';
    return unless exists $maxRate{$format};
    my $settings = settings($client);

    # every engine rule ends with --bitsout and --formatout. A file's name comes before them, so take the last match
    my $mode = $settings->{mode};
    my $max  = min( grep { $_ } playerRate($client), $format eq 'pcm' ? MAX_ANNOUNCED_RATE : () );
    # a fixed rate that the player cannot take, such as in a sync group, becomes the highest in its family that it can
    $max = outputRate( $settings->{rate}, $max, uc $format ) if $mode eq 'fixed';
    if ($max) {
        $command =~ s/^(.*)\s--maxSampleRate=\d+(?=\s)/$1/s;
        $command =~ s/^(.*\s)(?=--bitsout=\d+\s)/$1--maxSampleRate=$max --ratemode=$mode /s;
    }
    if ( $format ne 'mp3' ) {
        # raw PCM keeps the source's depth, which is what LMS expects of it
        my $bits = $format eq 'pcm' ? ( $transcoder->{sampleSize} > 16 ? 24 : 16 ) : $settings->{bits};
        $bits = min( $bits, playerBits($client) );
        $command =~ s/^(.*\s--bitsout=)\d+/$1$bits/s;

        my $song = $client->streamingSong();
        if ( $song && $format ne 'flc' ) {
            $announce{$id} = {
                url  => $song->currentTrack()->url,
                bits => $bits,
                rate => outputRate( decodedRate($transcoder), $max, uc $format, $mode ),
            };
        }
    }
    return $command;
}

# LMS announces a WAV or PCM stream to the player with the track's own depth, rate and byte order, not what our command
# makes of it. A player that goes by that, and not by the header, would play noise. So put ours into the message.
# It starts: command, autostart, format, sample size, sample rate, channels, endianness, one character each
my $origSendFrame;
sub installAnnounceHook {
    return if $origSendFrame;
    require Slim::Player::Squeezebox;    # LMS loads it with the first player
    $origSendFrame = Slim::Player::Squeezebox->can('sendFrame');
    unless ( $origSendFrame ) {
        $Plugins::SqueezeDSP::Plugin::log->error("sendFrame not found, WAV output may play as noise on some players");
        return;
    }
    no strict 'refs';
    no warnings 'redefine';
    *{'Slim::Player::Squeezebox::sendFrame'} = sub {
        my ( $client, $type, $data ) = @_;
        if ( %announce && $type eq 'strm' && ref $data && substr( $$data, 0, 1 ) eq 's' && substr( $$data, 2, 1 ) eq 'p' ) {
            my $changed = eval { _announced( $client, $$data ) };
            $Plugins::SqueezeDSP::Plugin::log->warn("Could not announce our output format: $@") if $@;
            return $origSendFrame->( $client, $type, \$changed ) if defined $changed;
        }
        return $origSendFrame->(@_);
    };
}

sub _announced {
    my ( $client, $frame ) = @_;
    my $master = $client->master();
    my $ours   = $announce{ $master->id() } or return;
    # not a stream of ours if the DSP has been switched off since, or if it is for another track
    my $song = $master->streamingSong() or return;
    return unless $song->currentTrack()->url eq $ours->{url} && Plugins::SqueezeDSP::Configuration::isOn($client);

    # each kind of player has its own codes for the rate
    my $track = bless { %$ours }, 'Plugins::SqueezeDSP::Output::Track';
    substr( $frame, 3, 1 ) = $client->pcm_sample_sizes($track);
    substr( $frame, 4, 1 ) = $client->pcm_sample_rates($track);
    substr( $frame, 6, 1 ) = 1;    # little endian
    return $frame;
}

# LMS plays this player's stream without our rules
sub forget {
    my $client = shift;
    delete $announce{ $client->id() };
}

# What LMS asks of a track to find those codes
package Plugins::SqueezeDSP::Output::Track;
sub samplerate { return $_[0]->{rate} }
sub samplesize { return $_[0]->{bits} }

1;
